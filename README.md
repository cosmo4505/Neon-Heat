# NEON HEAT

An endless top-down arcade getaway driver in a neon midnight city. Pure HTML5 Canvas, CSS and vanilla JavaScript: no build step, no dependencies.

## Play
- **Desktop:** `A`/`D` or `←`/`→` to steer · `Space` fires the power-up · `M` mutes · `Enter`/`R` restarts
- **Mobile:** tap the left/right half of the screen to steer · big button fires the power-up

Survive as heat climbs from 1 to 5 stars: faster cruisers, SWAT vans and roadblocks. Score = survival time + wrecked cops + drift bonus.

**Power-ups:** Nitro Ram (2s invulnerable boost that wrecks cops), Oil Slick (spins out chasers), EMP Pulse (stalls nearby cops for 3s). Wrecked cops and glowing street pads drop orbs that refill a charge or swap your gadget.

## Run locally
```bash
python3 -m http.server 8000
```

## Deploy
It's a static site: import the repo into Vercel (framework preset "Other", no build command) or serve the folder from any static host.

## Adding a district
City maps live in the `DISTRICTS` array at the top of `game.js`. Copy an entry and change its grid sizes, palette and traffic settings; it appears in the start screen's district picker automatically.
