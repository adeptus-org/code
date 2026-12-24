# The tabs

December 23, 2026. How the tabs of threads look and react. It replaces the look of the top bar in `BRIEF.md`, and changes nothing in what a tab is, which threads get one, or the keys (`PLAN.md`, numbers 117 to 132). The board is `boards/NoSideTabs.html`, and its first row is the shape at 3.6 times its size. No new colors.

**The open tab and the page below it are one surface.** They share a background, and one line of 1px goes around both without a break: along the page, up a curve, around the tab, and down again. Only one tab looks like this, so the eye never has to look for it.

## The shape

```css
.tabs { --tr: 10px; display: flex; align-items: flex-end; gap: 4px;
        height: 46px; padding: 0 16px 0 8px; position: relative; z-index: 1; }
.tabs nav { display: flex; align-items: flex-end; min-width: 0;
            margin-bottom: -1px; }               /* covers the page's top line */

.tab { position: relative; display: flex; align-items: center; flex: 0 1 auto;
       min-width: 72px; max-width: 280px; height: 38px;
       border: 1px solid transparent; border-bottom: 0;
       border-radius: var(--tr) var(--tr) 0 0; }

.tab.on { flex-shrink: .3; min-width: 120px; z-index: 1;
          background: var(--bg); border-color: var(--line); }

/* the curves at its feet */
.tab.on::before, .tab.on::after {
  content: ""; position: absolute; bottom: 0; pointer-events: none;
  width: var(--tr); height: var(--tr);
  background: radial-gradient(circle at var(--x) 0,
    transparent calc(var(--tr) - 1.2px),
    var(--line) calc(var(--tr) - .8px) calc(var(--tr) - .2px),
    var(--bg)   calc(var(--tr) + .2px)); }
.tab.on::before { right: 100%; --x: 0%; }
.tab.on::after  { left: 100%;  --x: 100%; }

/* the first tab lines up with the page */
.tab.on:first-child::before { content: none; }
.tabs:has(.tab.on:first-child) + .page { border-top-left-radius: 0; }
```

- **The parts of a pixel in the gradient matter.** With whole pixels the curve has steps. With these it is as soft as the browser's own corners.
- **The page starts 8px from the window**, and so does the first tab. The app's green mark is gone from the bar, because it took the place where the first tab has to be. Its place is the browser tab and the settings.
- **When the bar scrolls**, the scrolling box must not cut the curves or the 1px at the bottom: give it 10px at the sides and put the `margin-bottom: -1px` on it. If the first tab is open but scrolled away, the page's corner is round.
- The page's own corner is 18px. A tab is never so narrow that a curve reaches it.

## A tab

From the left: the thread icon or its mark, 8px, the name, and one of three things at the end.

| | Name | At the end |
|---|---|---|
| Open | `text` | Close. The page says the state already |
| Resting | `text2` | Its short state in `text3`, or nothing when it has a mark |
| Resting, under the pointer or focused | `text`, on a `raised` shape with a radius of 8, 4px from the top and 5px from the bottom | Close, in place of the state |
| Needs the person | `text` | The tile that the sidebar uses. It always stays, and there is no Close |

- **A resting tab never gets the shape of the open one**, also not under the pointer. It would look open.
- **Between two resting tabs** there is a line of 1 × 16px in `line`. It goes away next to the open tab and next to the one under the pointer.
- **A name that doesn't fit fades** over its last 14px, without dots, so a narrow tab shows letters. Do it with a mask and 14px of padding on the name: when the name fits, only the empty padding fades.
- **With many tabs** they all get narrower, down to 72px, or 112px for one that needs the person. The open one gives up the least. After that the bar scrolls, and the open tab is brought into view.
- **The pointer never changes a tab's width.** On a resting tab, Close lies over the end of the tab, where the state was, and the name fades before it.
- **Closing a tab must not move the others** while the pointer is over the bar. Keep their widths until it leaves.
- **Changing tabs isn't animated.** The page changes at once, so the tab does too.
- The marks of threads where nobody works, and the fixed tab of main, are in `MAIN.md`. Build the shape first, without them.

**Now, History and Changes keep their small filled shape.** Two rows of folder tabs would look like two windows.

## Check

The curve at 1×, 2× and at a browser zoom of 110%, in light and dark, with no gap and no double line. The first, a middle and the last tab open. One tab, and 30. A long name, and one of two letters. A tab that needs the person at its narrowest. Close by mouse, and by keyboard, where focus goes to the next tab.
