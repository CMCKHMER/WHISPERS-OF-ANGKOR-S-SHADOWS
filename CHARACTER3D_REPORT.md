# CHARACTER3D — COMPLETION REPORT

## Character visual & animation pass (villagers, foes, turn presentation)

Project: `CMCKHMER/WHISPERS-OF-ANGKOR-S-SHADOWS` · branch `main`
Base: the Phase 2 (camcol3d) build — this phase was implemented **on top of**
Phase 2 so no camera-collision work is lost.
Changed file: `public/game3d.html` (+116 / −10 lines, one patch, zero gameplay
logic changes).
Verified: headless Chromium against the real game loop — boot, plaza NPCs,
close-up face inspection, drowned-foe spawn, walk/run/turn telemetry, console
clean.

---

## 1. Section 1 inspection findings (recorded before any change)

- Player: `makeBopha()` → `makeActor()` → `buildHumanoid()` — one procedural
  `SkinnedMesh` (parts merged, 2-bone blending), bespoke head group with
  blinking eyelids, 16 layered hair strands with sway pivots, pleated skirt
  bone, expression rig. **Already met the player-character sections of the
  spec; left untouched.**
- NPCs: template defs in `buildNPCs()` (same `makeActor` pipeline) + bespoke
  `makeSreyNoch()` + foe actors `makeDrownedActor()` / `makeMonkActor()`.
- Geometry: fully procedural Three.js, vertex-colored toon kit; no GLTF/GLB.
- Skeleton: pelvis→spine→chest→neck→head, arms ×2, legs ×2 (+skirt bone).
- Animation: channel-keyframe `CLIPS` + `ClipPlayer` (cross-fade, playback
  speed sync, one-shots). Existing states: idle, walk, run, jump, talk, work,
  chant, play, pray, tend, hurt, shamble, atk1–3, dodge, die.
- Materials: `vtoonMat` cel bands + form shading, `hairMat` cold emissive,
  ink-outline hulls.
- Collision: circle colliders (player .42, NPC blockers .34).
- Scaling: dims multiplied per def; `headTop` derived for labels.
- Variation: dye-lot jitter, HEADWEAR (hat/wrap/flower), WARDROBE pieces,
  stroll AI — already stronger than "color swaps".
- Attachment: `outfit.decorate()` callbacks bound to real bones.
- Replaceability: data-driven outfits, swappable heads, name-keyed animation.

Gaps found → what this phase implemented (below). No sprint or turn-in-place
gameplay state exists, so none was invented (spec: only wire states gameplay
uses).

## 2. What changed

### a) `buildDefaultHead` — cleaner faces for every template NPC and foe
- **Eyes rebuilt**: flat almond sclera + sticker iris + pupil + glint + upper
  lash line (the old single dark almond read as a bead). Same construction as
  Bopha's bespoke eyes, sized for the merged-mesh budget.
- **Nose added** (soft, low-poly, skin-tinted).
- **Hair layered**: cap + darker root-shadow under-layer + occipital mass +
  side sections + brow-hugging fringe — grouped sections, no strand sim.
- **Beard** gains a mustache lens over the lip (Elder Chum, and any def with
  `beardCol`).
- **New optional outfit knobs** (additive; existing defs unchanged):
  `hairBob` (cheek-length curtains), `hairBun` (crown bun + tie), `braid`
  (tapering bead chain down the back).
- All previous knobs keep their exact semantics: `hairCol`, `hairLen`,
  `pigtail`, `bald`, `topknot`, `beardCol`, `browCol`, `eyeCol`.

### b) `buildNPCs` — per-character build variation
- New data-driven `build` field: multipliers on the humanoid dims
  (shoulder width, hip width, limb lengths). Applied after the existing
  `scale` multiplication; unlisted dims stay stock.
- Smith Veasna broad (+13% shoulders), Warden Kralanh broadest (+15%),
  Kru Sokha stockier, Elder Chum/Chantria/Tevy slighter, Srey a touch wider
  in the hip, Chantria +3% shin. Dara (child) untouched.
- Srey wears `hairBob: true`, Chantria `hairBun: true`.

### c) Turn-in-motion bank (presentation only)
- `updateBopha`: yaw rate → damped `spine.rotation.z` bank (~4–7° at full
  turn) + small head counter-tilt, applied AFTER `player.update`, on channels
  `driveBones` never writes. Yaw damping (angDamp 11), movement speeds
  (2.35 / 4.7) and all controls untouched. Telemetry confirmed
  (`_yawLean = -3.18` during a strafe turn).
- `finishNPC`: same bank for strolling villagers (clamped gentler), decays to
  zero at rest so work/talk/pray poses are untouched.

## 3. Protected systems audit — nothing else touched

Quests/story/dialogue text, inventory, combat rules, player statistics and
movement speeds, village layout, buildings, terrain, HUD, minimap, camera
(including the Phase 2 camcol3d system — this phase was rebased ONTO the
Phase 2 file and the patch applies cleanly over it), save system, Bopha's
construction/outfit/hair, the CLIPS library, Srey Noch's bespoke build: all
byte-identical to before.

## 4. Verification performed

- `node --check` on the extracted module script — clean.
- Headless Chromium: full boot (ground → wall → wilds → NPCs → bopha → ready),
  zero console errors (only the two pre-existing THREE deprecation warnings).
- Close-up inspection screenshots: Elder Chum (bald + beard + topknot), Dara
  (pigtails + new eyes), Srey Rice Merchant (hairBob curtains + new eyes),
  Chantria (hairBun + refined eyes + lash line), Smith Veasna (hat + broad
  build), Tevy (stall-blocked but intact), Srey Noch (bespoke, untouched),
  spawned drowned foe (pale eyes + layered hair on green skin).
- Movement: walk stride, run, strafe-turn — animations, stride sync, hair
  sway, skirt sway all correct; turn bank visible and subtle.
- Phase 2 camera occlusion confirmed still working in the combined build.

## 5. Spec gap note

The CHARACTER3D prompt was truncated mid-Section 16 ("Feet & Grounding —
Verify: foot placement, character height, terrain intersection, slopes—”).
Everything after that section (testing requirements, acceptance tests, report
format details, stop directive) was never received. This report follows the
established phase-report format; foot/ground verification is covered by the
existing systems (soleY clearance, FK ground-contact compensation in
`driveBones`, terrain damp follow — all pre-existing and untouched) plus the
visual checks above. If the missing sections contain additional acceptance
tests, send them and they will be run against this build.

## 6. How to apply

Two equivalent paths:

1. **Drop-in file** — `character3d_game3d_drop_into_public.html` (Phase 2 +
   CHARACTER3D combined): copy over `public/game3d.html`, commit, push.
2. **Patch** — `character3d_phase.patch` applies cleanly with
   `git apply character3d_phase.patch` on top of the Phase 2
   (`phase2_game3d_drop_into_public.html`) base, then commit + push.

Note: neither Phase 2 nor this phase is on GitHub yet — the live GitHub Pages
build is still the pre-Phase-2 file, because the sandbox has no push
credentials and the 790 KB game file cannot pass through the plugin's
file-upload tooling safely. Apply either path above from a machine with push
rights and GitHub Pages updates immediately.
