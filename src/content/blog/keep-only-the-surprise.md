---
title: 'Keep only the surprise'
description: 'The data behind my map of Mexico lost almost half its weight, and not one point moved. One reason is an old idea: let one map predict the other, and keep only what the guess gets wrong.'
pubDate: '2027-01-01T21:05:00Z'
---

My [map of Mexico](/cartogram/) draws the country twice: once by land, once by people. Drag the slider, and the desert shrinks while the cities swell.

It was also heavy. On a slow phone, you waited ten seconds to see it. I care about [open data](/about/), especially in Mexico, where it is abundant but inaccessible, and a map that keeps people waiting doesn't help.

The easy fix was to keep fewer points. But that draws a different map, and my rule is to [refine, never distort](/writings/refine-never-distort/). So every point stayed exactly where it was, and the map's data still lost almost half its weight.

![Two phone screens side by side. Before, the page still says "Loading the map". After, Mexico drawn by population is already on the screen.](../../assets/keep-only-the-surprise/second-nine.png)

*The same page, nine seconds after opening it on a simulated slow phone.*

Claude, the AI I build with, found the weight, wrote the code, and ran the checks. I decided what to start and what to ship.

| | Before | After |
|---|---|---|
| Map data (KB) | 1,563 | 832 |
| First visit (KB) | 1,972 | 1,241 |
| Wait (seconds) | 10.1 | 6.7 |
| Memory (MB) | 27 | 9 to 10 |

## One map already knows the other

The file lists 235,640 border points, and each one has two positions: one on the land map, one on the people map. We stored both in full, as if they were strangers.

They aren't. The people map is the land map, stretched, and neighbors stretch alike. If one step along a border comes out tilted left and twice as long on the people map, the next step probably will too.

So now the page guesses. The land map is still written in full. The page takes one of its steps, bends it the way the previous steps bent, and calls that its guess for the people map. Of the people map, the file keeps only where each border starts, and the misses: the small corrections from guess to truth. The page applies each one, learns from it, and takes the next step.

![The border between Monterrey and Guadalupe drawn twice, by land and by people. Rings mark where the page expects each point of the people map. One ring is far from its point. The rest sit on theirs.](../../assets/keep-only-the-surprise/one-border-two-maps.svg)

*The border between Monterrey and Guadalupe on both maps, each at its own scale: by people, it is about ten times longer. Each ring is a guess, and each dot is the truth. The first long step fools the page. It learns, and after that it barely misses.*

The guess is exactly right only 7% of the time. That's fine. It just has to be close, because small corrections are short to write. And a bad guess costs bytes, never truth.

The idea is old. Another Claude, a human one, described it in 1951. [Claude Shannon](https://archive.org/details/bstj30-1-50) asked someone to guess a text one letter at a time. Each right guess became a dash, and each wrong one was replaced by the correct letter. Of 129 letters, 89 turned into dashes. Nothing was lost, he explained, because an identical twin would make the same guesses and could fill in every dash.

In my map, the twin is your browser. That's why the rule only adds, subtracts, multiplies, divides, and rounds: every browser does those exactly alike. One different guess could spread, and draw a different Mexico.

Others use the same trick. [PNG](https://www.w3.org/TR/png/#9Filters) guesses a pixel from its neighbors. [Gorilla](https://www.vldb.org/pvldb/vol8/p1816-teller.pdf), Facebook's time series database, guesses when the next reading will arrive, and about 96% of its timestamps fit in a single bit.

## Only the surprises

Most of the work went as planned. In the spirit of the file, here is only what didn't.

- **The clever part was the smaller part.** The guess earned about a third of the saving. The rest came mainly from something dull: writing most numbers as single characters instead of digits, commas, and brackets.
- **Claude broke a rule I had published.** I once wrote "[measure the file you ship](/writings/how-i-deployed-martinme-dev/#six-months-later-what-the-setup-missed)". The first weight came from a copy on my Mac, and it was 129 KB too low, because the real server compresses less.
- **The old map didn't match itself.** Claude compared the old and new maps 916 times, and 8 pictures differed. Then it compared the old map with itself, and that differed too. It was noise from the graphics card. Before comparing two things, compare one of them with itself.
- **The memory went up.** The file shrank, and the page's memory grew by 2 to 3 MB. It turned out the page was keeping the whole file after drawing the map. Once it let go, it needed 9 to 10 MB instead of 27. Watch a number you aren't trying to improve.

## What you don't send, you must share

The trick has a price: both sides must already hold the same rule.

I suspect people work this way too. Old friends can say a lot with one look, because each can guess the rest. But if they agreed about everything, the look would say nothing.

So share enough to be brief, and stay different enough to have something to say.

*The [code](https://github.com/martinme-dev/martinme.dev/blob/main/src/map-pack.ts) is 156 lines, and a test blocks every deploy if the small file ever disagrees with the original. If you can make it smaller still, I'd love to see how. Map data: [INEGI](https://www.inegi.org.mx/programas/ccpv/2020/), 2020 census, with simplified borders.*
