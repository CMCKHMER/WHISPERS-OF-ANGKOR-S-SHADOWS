# ANATOMY3D — Character Model & Physics Upgrade

## Rounded anatomy, body definition, realistic movement physics

Project: `CMCKHMER/WHISPERS-OF-ANGKOR-S-SHADOWS` · branch `main`
Changed file: `public/game3d.html` (single-file Three.js game; characters are
fully procedural — no GLTF assets, one `SkinnedMesh` per character built from
merged vertex-colored toon parts).
Scope: **character models, animation and movement physics only.** No changes
to environment, lighting, UI, combat rules, quests, dialogue, camera or
collision. All gameplay logic preserved byte-for-byte except the movement
integration described in §3.

---

## 1. What the character system was (inspection first)

- `makeBopha()` / `buildNPCs()` / `makeSreyNoch()` / `makeDrownedActor()` /
  `makeMonkActor()` all funnel through `makeActor()` → `buildHumanoid()`.
- Torso was **three stacked primitives**: a waist capsule (spine→pelvis), a
  ribcage capsule (chest→spine) and a pelvis sphere — smooth-ish, but the
  silhouette was "assembled from tubes", with per-part 2-bone blend seams.
- Limbs were tapered capsules with **no muscle profile**; shoulders were
  bare spheres; template heads had no jaw, chin or ears.
- Animation: channel-keyframe `CLIPS` + `ClipPlayer` (cross-fade, stride
  sync). Walk/run already had contralateral arms; pelvis only translated.
- Movement: positions integrated **instantly** from input (0→full speed in
  one frame; dead-stop on release).
- Hair: 16 pivots on Bopha (+ Srey Noch) driven by a fixed sine sway;
  skirt bones existed but only Bopha's was animated.

## 2. Phase 1+2 — Rounded anatomy & body definition

- **`torsoLoftGeo()`** — the centerpiece: one continuous elliptical loft
  from seat to neck base, ~25 Catmull-Rom-sampled rings, replacing the
  waist capsule + ribcage capsule + pelvis sphere assembly.
  - True waist S-curve (hip flare → pinch → rib flare), elliptical
    cross-sections blending hip (z/x 0.77) → waist → chest, rounded
    upper chest flowing into the neck.
  - **3-bone smooth skinning** (pelvis/spine/chest as continuous y-based
    weight bands) — leans and twists now curve through the whole torso
    instead of creasing at part seams. No seams → no gaps, ever.
  - Every ring control radius is derived from the SAME outfit knobs the
    old parts used (`waistR1/R2`, `ribR1/R2`, `ribLen`, `pelvisR/SX/SZ`,
    `waistSZ`), so every character keeps her/his exact silhouette and all
    fitted decorations (Bopha's collar/yoke/skirt band, Noch's lace,
    Kralanh's armor bands, Sokha's shawl) keep their clearances.
  - Baked micro-AO: under-bust, waist sides, seat dome (0.93–0.97 factors).
- **`limbGeo()` profiles** — gaussian muscle bumps on the taper (biceps
  +10%, forearm +8.5%, quad +10%, calf +13%, scaled by a per-character
  `muscle` knob), optional elliptical z/x ratio. End radii stay exact, so
  every cap/stocking/cuff still fits; **stocking/sock over-tubes re-map the
  same profile** so the knit always rides ~6mm proud of the bulge beneath.
- **Deltoids** — shoulder caps became sloped deltoid masses (elongated,
  tilted down-outward), `outfit.deltoid` 0..1 (0 for Bopha whose puff
  sleeves cover the shoulder, 0.8 for Noch).
- **Shoulder lat-wings** — the loft's upper-chest rings widen laterally
  (x-only, +16% at the clavicle line, tunable `outfit.latW`) so the torso
  meets the shoulder caps and deltoids. This closes the dark void at the
  armpit where the old tube torso left air between arm and body — a
  defect present on the base build (confirmed on both renders), now
  verified closed on both sides.
- **Trapezius wedges** for template NPCs/foes (shirt-colored, skipped by
  Bopha/Noch who wear their own yokes).
- **Faces** — template heads gained a jaw/chin mass (tapered lower face)
  and ears; Bopha/Noch bespoke heads untouched.
- **Sarongs** — NPC skirt tubes are now folded cloth (`sarongGeo`):
  vertical wrap folds with per-fold shading + hem flare, not bare pipes.
- **Per-character body types** (`build` field): Veasna broad shoulders
  (+13%), Kralanh broadest (+16% sh, +18% arm girth, armor-fitted chest
  +6%), Sokha stocky, Elder Chum frail (−6% chest, muscle 0.55), Chantria
  dancer-waist (−6%), Srey hip +6%, Dara (child) untouched, drowned gaunt,
  monk heavy. Subtle — no bodybuilder inflation (bumps ≤ 13%).

## 3. Phase 3 — Realistic movement physics

- **Momentum**: Bopha's planar velocity now eases toward the input target
  (accel τ≈0.11s, stop τ≈0.06s). Start carries weight, stops settle;
  attacking from a run carries a short skid (τ 0.045s), a dodge sheds it
  fast so the backstep never fights the run. Jump air-control, knockback,
  dodge, lunge and all speeds unchanged.
- **New animation channels** (all optional; every existing clip still
  works): `pelvisYaw` (hip rotation), `pelvisRoll` (weight shift — with
  automatic counter-abduction at the hips so the soles stay planted),
  `spineTwist` (torso rotation distributes over two joints),
  `chestBend` (upper-back pitch), `legX.ank` (heel-strike/toe-off),
  `armX.wr` (wrist follow-through).
- **Clip upgrades**: walk/run/shamble/idle/atk1-3/dodge/die re-keyed with
  hip yaw ±5.7°/±8°, pelvis roll per step, counter-rotation, ankle roll
  (walk ±0.26 rad), run hunch, attack hip rotation into strikes.
- **FK ground compensation extended** to include the ankle channel (foot
  pitch = hip+knee+ankle), so the pelvis lift keeps soles planted through
  the new heel-toe roll.
- **Head stabilization** — the gaze counters 22% of body pitch/roll
  automatically (driveBones) plus the dynamics layer below.
- Villager strolls ease in/out (`spdSm` damped, stride rate tracks the
  eased speed); foes get the same treatment via their shamble rate.

## 4. Phase 4 — Secondary motion (springs)

- **`updateBodyDynamics()`** post-pass (the proven turn-bank pattern:
  applied after `ClipPlayer.update`, nothing accumulates):
  momentum lean (accelerate → lean in, stop → settle back), turn bank
  (yaw rate → spine/chest roll + head counter-tilt), landing impulse
  (knees + pelvis absorb, scaled by impact speed — set on touchdown).
- **Hair springs**: every hair pivot (Bopha's 16 strands, Srey Noch's
  twin tails) is a critically-damped spring driven by measured
  acceleration, speed, turn rate and an idle breeze — replaces the old
  fixed sine. Reacts to walking, running, turning, jumping, dodging,
  attacking, stopping.
- **Skirt/cloth springs**: Bopha's pleated skirt and every sarong skirt
  bone swing on the same spring (hem streams back when running, sways on
  turns, flares slightly while falling). Clamped (±0.6 rad) — no ring-up,
  no body clipping.
- Equipment (spear, satchel, armor) is merged skinned geometry and follows
  the body through the same skeleton.

## 5. Phase 5 — Rigging

- 3-bone smooth torso weights (above) — the "smooth skin weighting" and
  "no gaps" requirements, by construction.
- Ankles articulate (new joint usage); wrists flex; spine twists over two
  joints; pelvis yaws/rolls with counter-abduction — every listed joint
  (neck, shoulders, spine, waist, hips, elbows, wrists, knees, ankles) now
  moves in the animation set.
- Feet remain grounded: the analytic FK drop compensation (pelvis lift by
  lowest-leg drop) is preserved and extended to the ankle pitch.
- Full IK intentionally NOT bolted on: the existing analytic compensation
  is effectively a 1-D grounding solution that already keeps soles
  planted; replacing it with a general solver would risk every authored
  clip. The rotational grounding (ankle roll + counter-abduction) adds the
  visible IK-like behavior the spec asks for.

## 6. Phase 6 — Surface detail

- Loft micro-AO (under-bust, waist, seat), per-fold sarong shading,
  deltoid/trapezius masses improving silhouette read.
- Existing systems preserved: cel gradient bands, world-space form
  shading, ink-outline hulls, hair rim-glow, dye-lot tint jitter.
- Night readability unchanged (same materials, same lighting).

## 7. Phase 7 — Performance

- Torso loft is ~350 verts replacing ~680 (3 parts) per character.
- Distant foes animate at 20 Hz instead of 60 Hz (≥32 m, bosses exempt);
  NPC secondary springs skip beyond 32 m. No new draw calls; new code
  allocates nothing per frame (module-level scratch vectors).
- Measured: draw calls 452→453, triangles 1,104,420→1,104,626 with 11
  humanoid actors on screen (headless SwiftShader run; the GPU work is
  unchanged, the CPU-side animation is cheaper at distance).

## 8. Phase 8 — Verification (all automated, headless Chromium)

All 36 automated checks pass (see `scripts/verify-game.mjs` in the
working environment), headless Chromium against the real game loop:

- boot with **zero console errors**; torso loft present on all 11
  humanoid characters (267 blended-weight verts each);
- **silhouette smoothness**: profile kink (2nd derivative over the torso
  rings) ≤ 6.2 mm everywhere — vs **120.5 mm** on baseline Bopha and
  **56.6 mm** on baseline Srey (the old capsule-cap seams, decorate-part
  silhouette jaggedness, and the 2 cm rib-hem collapse zone at y≈1.16
  where the old flat-capped rib tube met the neck are all gone);
- **anatomical relations** per character: hip > waist < chest
  (e.g. Bopha 127/72/99 mm half-widths);
- animation channels: pelvis yaw 0.198 rad, pelvis roll 0.089,
  spine twist 0.099, ankle roll L/R 0.51/0.45, wrist 0.139 during walk;
- momentum: starts at 70% of terminal speed, reaches 90% in ~0.25 s,
  stops settle over ~0.15 s (was 0→100% and 100%→0 in one frame);
- springs: hair mean trail +0.06 rad when running; skirt hem streams
  back +0.26 rad (idle 0.04);
- landing absorb: knee +0.12–0.22 rad above idle for ~0.3 s, scaled by
  impact speed;
- regressions: NPC dialogue opens, combat strike damages foes, jump apex
  preserved (0.77 m), no NaN / detached bones after the full motion
  sequence.

**Visual (VLM) verification** — an image-understanding model reviewed the
before/after renders: the AFTER build shows "a smoother, more continuous
torso — the waist-to-hip transition flows with a subtle curve into the
skirt" with "no broken meshes, gaps or detached parts" and "no obvious
clothing clipping" (the BEFORE render was independently described as
"stacked tubes ... joint gaps, and hair clipping all present"). The
drowned/monk foes: "discernible torso taper and shoulder mass ... a
jawline and neck rather than a floating head ... robes read as folded
cloth, not a mathematically plain cone ... feet grounded, no broken
meshes". The one actionable VLM finding — the armpit void — became the
lat-wing fix above and was re-verified closed on both sides.

Screenshots: boot, Bopha face/body/side/back, per-NPC gallery, drowned +
monk foes — captured before and after (see working environment
`/tmp/woas-baseline` vs `/tmp/woas-final`).

## 9. Post-release fix — torso corkscrew during sustained movement

A user report ("character breaks when I move") surfaced a bug the original
verification missed: `updateBodyDynamics()` adds the turn-bank with
`spine.rotation.z +=` / `chest.rotation.z +=`, but `driveBones()` never
wrote those two channels — so the add was **permanent, every frame**.
The torso roll accumulated ~0.03 rad per game-frame; after ~a minute of
walking the upper body corkscrewed into the chest (head bone measured
0.4 m below bind height; rendered as a folded, stretched mess — the
"screenshot" report).

Why the original 36 checks missed it: the headless rig runs at ~1.6 fps,
so the entire test suite only exercised ~1.2 game-seconds of walking
(≈0.3 rad accumulated — subtle); a player at 60 fps accumulates 60×
faster.

Fix: `driveBones()` now owns `spineRoll`/`chestRoll` (set every frame
like every other channel, with a regression-guard comment), making the
dynamics add a per-frame offset exactly as designed.

Verification of the fix:
- new automated check "sustained-walk stability" (walk 16 × 2.1 s,
  assert head stays up and |roll| bounded): **max |spine.z| = 0,
  max |chest.z| = 0** across the whole run (the broken build showed
  monotonic growth 0.07 → 0.34+ rad over 36 frames);
- 37/37 automated checks pass;
- after 90 s of continuous walk+run: head bone at exact bind height
  (1.455 m), zero residual roll;
- VLM review of late-motion frames: "upright and assembled ... no
  folding, corkscrewing, or mesh stretching ... reads as a healthy,
  animated walking/running character".

## 9b. Post-release fix #2 — sarongs hung 21 cm too low

A second user report ("clothing doesn't look right") exposed a geometry-
origin mistake in the folded-cloth sarong: `sarongGeo` hangs from its
origin (top ring at y=0) unlike the old centered cylinder, but the old
`-H/2 + 0.02` translate was kept — pushing every template-NPC sarong and
the drowned/monk robes down to mid-thigh. Exposed pale thighs read as a
light patch clipping through the skirt (Chantria's hip), and the gap
between tops and skirts read as hard seams (Dara).

Fix: the `+0.02` lift alone; the top ring now sits at pelvis+0.04 —
byte-for-byte the old build's waistband height. Bopha (pleated skirt)
and Srey Noch were never affected.

Verification: a new "sarong placement" check measures every skirted
character's top ring in bind space (all 7 sarong NPCs + Bopha at the
designed height, was pelvis−0.17); 45/45 automated checks pass; VLM
close-up review confirms waist-height skirts, no gaps, no poke-throughs
(the one remaining "pale patch" near a waistband is the character's
anatomically correct resting hand).

## 10. What was deliberately NOT touched

Quests, story, dialogue text, inventory, shop, forge, combat rules and
tuning, player speeds (2.35/4.7), foe stats/AI, village layout, buildings,
terrain, water, sky, lighting, HUD, minimap, camera, save system, audio,
the wraith/krasue/naga/boss bespoke non-humanoid foe models (floating
ghost-shapes without humanoid anatomy — out of scope for anatomy work),
Bopha's head/face/hair design, Srey Noch's bespoke head and lace layers.
