// Fast inner loop of a local map experiment. No I/O or third-party libraries.
// At a fixed drawing, J maps displacements of a small number of spline
// controls to changes in area or squared radius. Solve for a smooth velocity
// with J^T (J J^T + D)^(-1) b. Neither dense matrix is ever stored.
#include <algorithm>
#include <cmath>
#include <cstdint>
#include <numeric>
#include <unordered_map>
#include <vector>

namespace {
using Values = std::vector<double>;

struct Point {
    double x = 0, y = 0;
    Point operator*(double s) const { return {x*s, y*s}; }
    double dot(Point p) const { return x*p.x + y*p.y; }
    Point& operator+=(Point p) {
        x += p.x;
        y += p.y;
        return *this;
    }
};

static_assert(sizeof(Point) == 2*sizeof(double));

struct Stencil {
    int cell[9];
    double weight[9];
};

struct Entry {
    int node;
    Point gradient;
};
using Matrix = std::vector<std::vector<Entry>>;

void weights(double t, double w[3]) {
    // The three quadratic B-spline basis functions add to one.
    w[0] = .5*(.5-t)*(.5-t);
    w[1] = .75-t*t;
    w[2] = .5*(.5+t)*(.5+t);
}

// Only allocate cells used in the drawing. Number in encounter order.
int sample(const Point* points, std::vector<Stencil>& table, double h,
           double power, double phase) {
    std::unordered_map<std::int64_t, int> index;
    double amplitude = std::pow(h, power);
    for (size_t i = 0; i < table.size(); ++i) {
        double x = points[i].x/h + phase, y = points[i].y/h + phase;
        auto a = std::llround(x), b = std::llround(y);
        double u[3], v[3];
        weights(x-a, u);
        weights(y-b, v);
        for (int k = 0; k < 3; ++k) {
            for (int j = 0; j < 3; ++j) {
                auto key = (std::int64_t(a+k) * 4294967296LL) + std::uint32_t(b+j);
                auto cell = index.try_emplace(key, index.size()).first;
                table[i].cell[3*k+j] = cell->second;
                table[i].weight[3*k+j] = u[k]*v[j]*amplitude;
            }
        }
    }
    return int(index.size());
}

// Gather each control once per region, including holes and disconnected parts.
void accumulate(Matrix& rows, const std::vector<Stencil>& table, int cells, int base,
                const int* ids, const int* offset, const Point* gradient) {
    std::vector<int> used(cells, -1);
    for (size_t j = 0; j < rows.size(); ++j) {
        auto& row = rows[j];
        size_t first = row.size();
        for (int k = offset[j]; k < offset[j+1]; ++k) {
            const auto& stencil = table[ids[k]];
            for (int a = 0; a < 9; ++a) {
                int cell = stencil.cell[a];
                int& i = used[cell];
                if (i < 0) {
                    i = int(row.size());
                    row.push_back({base + cell, {}});
                }
                row[i].gradient += gradient[k]*stencil.weight[a];
            }
        }
        for (size_t i = first; i < row.size(); ++i) used[row[i].node-base] = -1;
    }
}

double dot(const Values& a, const Values& b) {
    return std::inner_product(a.begin(), a.end(), b.begin(), 0.);
}

void solve(Matrix& rows, std::vector<Point>& nodes, const double* target,
           const double* damping, int iterations) {
    const size_t m = rows.size();
    Values x(m), residual(m), product(m);
    for (size_t i = 0; i < m; ++i) {
        double sum = 0;
        for (auto& a : rows[i]) sum += a.gradient.dot(a.gradient);
        double scale = 1/std::sqrt(std::max(sum, 1.e-22));
        for (auto& a : rows[i]) a.gradient = a.gradient*scale;
        residual[i] = target[i]*scale;
    }
    auto transpose = [&](const Values& z) {
        std::fill(nodes.begin(), nodes.end(), Point{});
        for (size_t i = 0; i < m; ++i)
            for (auto& a : rows[i]) nodes[a.node] += a.gradient*z[i];
    };

    // Conjugate gradients. The positive diagonal also damps incompatible goals.
    Values direction = residual;
    double r2 = dot(residual, residual);
    const double threshold = std::max(1.e-23, r2*1.e-12);
    for (int k = 0; k < iterations && r2 > threshold; ++k) {
        transpose(direction);
        for (size_t i = 0; i < m; ++i) {
            double q = damping[i]*direction[i];
            for (auto& a : rows[i]) q += a.gradient.dot(nodes[a.node]);
            product[i] = q;
        }
        double step = r2/std::max(1.e-23, dot(direction, product));
        for (size_t i = 0; i < m; ++i) {
            x[i] += step*direction[i];
            residual[i] -= step*product[i];
        }
        double next = dot(residual, residual);
        for (size_t i = 0; i < m; ++i)
            direction[i] = residual[i] + (next/r2)*direction[i];
        r2 = next;
    }
    transpose(x);
}
} // namespace

// Internal ABI for fit.py. Each point is a contiguous pair of doubles.
// Build the same stencils twice to bound memory on a laptop.
extern "C" int field(int count, int constraints, const Point* p, Point* velocity,
                     const int* ids, const int* offset, const Point* grad,
                     const double* target, double fine, int levels, double power,
                     const double* damping, int iterations, double phase) {
    std::vector<Stencil> table(count);
    Matrix rows(constraints);
    int total = 0;
    for (int level = 0; level < levels; ++level) {
        int cells = sample(p, table, std::ldexp(fine, level), power, phase);
        accumulate(rows, table, cells, total, ids, offset, grad);
        total += cells;
    }
    std::vector<Point> nodes(total);
    solve(rows, nodes, target, damping, iterations);

    int base = 0;
    std::fill(velocity, velocity+count, Point{});
    for (int level = 0; level < levels; ++level) {
        int cells = sample(p, table, std::ldexp(fine, level), power, phase);
        if (base + cells > total) return 1;
        for (int i = 0; i < count; ++i) {
            Point sum;
            for (int k = 0; k < 9; ++k)
                sum += nodes[base+table[i].cell[k]]*table[i].weight[k];
            velocity[i] += sum;
        }
        base += cells;
    }
    return base != total;
}
