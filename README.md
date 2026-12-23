# NEON HEAT

An endless top-down arcade getaway driver in a neon midnight city. Pure HTML5 Canvas, CSS and vanilla JavaScript: no build step, no dependencies.

## Play
- **Desktop:** `A`/`D` or `←`/`→` to steer · `Space` fires the power-up · `M` mutes · `Esc`/`P` pauses (so does leaving the tab or window) · `Enter`/`R` restarts · `Esc` returns to the menu after a run
- **Mobile:** tap the left/right half of the screen to steer · big button fires the power-up

Survive as heat climbs from 1 to 5 stars: faster cruisers, SWAT vans and roadblocks. Score = survival time + wrecked cops + drift bonus.

**Power-ups:** Nitro Ram (2s invulnerable boost that wrecks cops), Oil Slick (spins out chasers), EMP Pulse (stalls nearby cops for 3s). Wrecked cops and glowing street pads drop orbs that refill a charge or swap your gadget.

**First runs:** until Volt is unlocked, each run opens with fewer police for about 30 seconds (`ROOKIE_COPS`) and shows the controls on screen.

**Garage:** every score you bank adds to your career points, which unlock cars. All stats live in `CARS` in `game.js`.
- **Interceptor** (starter): 3 armor, starts with 2 of 3 charges, balanced.
- **Volt** (5,000 career points): faster, 2 armor, 4 charges, and a magnet that pulls in a nearby power-up every 7s (it skips orbs you can't use, or that would swap out a loaded power-up).
- **Enforcer** (25,000 career points): slower and wider, 4 armor, 2 charges at most, a longer but slower Nitro Ram, and it smashes through traffic without damage.

**Districts**
- **Midtown:** a street grid of avenues, blocks and park plazas with yellow cabs.
- **Harbor:** container yards, drift plazas and piers over open water, joined by narrow drawbridges. Dock edges are solid barriers, so you slide along them like any other wall.
- **Vice:** a Miami-style barrier island. An Art Deco street grid with a wide palm boulevard and sports cars, then open sand along the ocean. Sand is about 15% slower and slides more, for you and the police. Umbrellas can be knocked over; cabanas, lifeguard towers and the shoreline are solid.

## Run locally
```bash
python3 -m http.server 8000
```

## Deploy
It's a static site: import the repo into Vercel (framework preset "Other", no build command) or serve the folder from any static host.

## Build for Poki
```bash
python3 tools/build_poki.py
```
This writes `dist/neon-heat-poki.zip`: the same game with the Poki SDK script added, and the test hook and share tags removed. On any other site the Poki calls in `game.js` do nothing. The store thumbnail is `promo/thumbnail.png`.

## Adding a district
City maps live in the `DISTRICTS` array at the top of `game.js`. For another street grid, copy the Midtown entry and change its grid sizes, palette and traffic settings; it appears in the district picker automatically. Harbor uses its own hand-built layout (`HarborMap`).
