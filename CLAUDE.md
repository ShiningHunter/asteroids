# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Running the Game

Open `index.html` directly in a browser — no build step, no server required.

```bash
open index.html
```

## Architecture

Two files only: `index.html` (canvas shell) and `asteroids.js` (all logic).

### Central State

One global `game` object holds all mutable state: `state`, `score`, `lives`, `level`, `ship`, `asteroids[]`, `bullets[]`, `ufoBullets[]`, `ufo`, `particles[]`, and timers. No classes.

### Game Loop

`requestAnimationFrame` → `gameLoop(timestamp)` → `update(dt)` + `draw()`. Delta-time (`dt`) is capped at 3× to prevent spiral-of-death on tab switch.

### Entity Lifecycle

Entities are never spliced mid-loop. Set `entity.active = false` during collision/update; `pruneInactive()` filters all arrays at end of each frame.

### Audio

All sound is synthesized via Web Audio API — no audio files. The `audio` object contains:
- SFX methods: `playShoot()`, `playExplosion(size)`, `startThrust()` / `stopThrust()`, `startUFO(size)` / `stopUFO()`, `playBeat(tone)`
- `audio.music` — 16-step sequencer (bass + melody + arpeggio in A minor). Call `audio.startMusic()` on game start, `audio.stopMusic()` on game over/title.

AudioContext is created on first keydown (browser autoplay policy).

### Game States

`'title'` → `'playing'` → `'gameover'` → `'title'`

- `startGame()` resets state and calls `initLevel()`
- `initLevel()` spawns asteroids and resets timers; preserves the ship if alive
- `killShip()` handles respawn delay vs. game over transition

### Scoring & Progression

Score table in `SCORE_TABLE`. Extra life every `EXTRA_LIFE_AT` (10 000) points. Level count controls asteroid spawn count (`min(2 + level, 11)`) and UFO spawn frequency.
