// Every number that sets how the game plays, in one place, so upgrades and timed battles can change them later
// without touching the driving or fighting code. Lengths are town voxels (a quarter metre), speeds voxels a second.

// The cars themselves (bodies, guns, armour, wheels, engines, gadgets, what each costs and how a build adds up) are in
// parts.js, which the garage reads.

// ---- crashing ----------------------------------------------------------------------------------------------------
// (how hard a car must hit a building to break through it is in BUILDINGS below)
export const CRASH = {
  slow: 260,        // a car loses all its speed after knocking out this many voxels (less for fewer)
  bump: 13,         // a car stopped by a wall faster than this (voxels a second, square into the wall) is hurt ...
  wallHurt: 0.05,   // ... losing this much health (times 4) for every voxel a second over `bump`
  carHurt: 0.32,    // health a car takes for every voxel a second it is hit at by another car
  ramShare: 0.35,   // the share of that the car doing the ramming takes itself
  maxHit: 65,       // the most one crash can take off the car hit (balance rule 3: no one-hit wrecks; a starter car has 140)
  kick: 1.0,        // how hard cars bounce off each other
};

// ---- the engines' note (enginesound.js) -----------------------------------------------------------------------------
// The engine loop's pitch follows the revs, and the revs follow a gearbox: they climb through each gear, drop as it
// shifts up, and sit in the upper middle of the range at top speed (not at the redline, which is a buzz). rpm runs 0
// (idle) to 1 (redline); k is the car's speed over its top speed.
export const ENGINE_NOTE = {
  gears: [4, 1.96, 1.26, 0.74],   // revs per k in each gear: shifts at about a fifth, half and two thirds of top speed,
                                  // and top gear at top speed holds 0.74
  up: 0.88, down: 0.4,   // shift up at this many revs, back down below this
  shift: 0.16,           // seconds off the gas for a shift up (the note dips)
  dip: 0.3,              // how far off the gas a shift takes it (0 all the way)
  idle: 0.16,            // the revs sitting still
  launch: 0.5,           // the revs pulling away with the gas down (the clutch slipping)
  climb: 6, drop: 3.5, snap: 14,   // how fast the revs rise, fall off the gas, and fall in a shift
  rate: [0.62, 1.22],    // playback rate = rate[0] + rpm x rate[1] (x the engine part's pitch): idle 0.82, top speed 1.52
  vol: [0.36, 0.2, 0.3], // volume = vol[0] + rpm x vol[1] + on-the-gas x vol[2]
  tone: [700, 7500],     // a low-pass on the loop: muffled at idle off the gas, open at high revs on it (Hz)
  lift: 0.03,            // off the gas the note sags this much
  boost: 0.08,           // nitro lifts the note
  spool: 1.6,            // the jet turbine (no gears): how fast it winds up
};

// ---- the road's sounds (roadsound.js) ------------------------------------------------------------------------------
// One set of driving sounds for every mode (tyres, scrapes, knocks, wind, pass-bys, landings, a hurt engine), mixed
// for each: `ROAD_MIX.all` holds the shared numbers and each mode (a map's `mode`) changes only what it needs.
// Volumes are shares (1 = as cut).
export const ROAD_MIX = {
  all: {
    squeal: 1,          // tyres squealing on tarmac: cornering hard, sliding, braking hard, spinning away from a stop
    asphalt: 1,         // how much of the ground squeals (tarmac); the rest is the gravel skid (skid_loop)
    gravel: 1,          // the gravel skid, on dirt, grass and a map's rough ground
    cornerFrom: 0.5,    // the share of a car's grip a turn must use before its tyres start to squeal ...
    latGrip: 21,        // ... where a car's grip in a turn is its spec.grip times this (voxels a second squared)
    brakeFrom: 24,      // braking hard above this speed squeals the tyres
    spin: 0.55,         // the chirp of the wheels spinning up from a standstill (0 for none)
    rivals: 0.7,        // the nearest rival squealing (one loop, for the loudest of them)
    scrape: 1,          // metal grinding along a wall, or door to door with another car
    wind: 1,            // the air rushing past at speed
    windFrom: 30,       // ... from this speed up
    whoosh: 1,          // a car rushing past close by ...
    passNear: 16,       // ... within this many voxels ...
    passSpeed: 24,      // ... this much faster or slower than the player
    knock: 1,           // two cars touching too gently to crunch
    knockGap: 0.1,      // the least time between two knocks (with eight cars in a ring they can stack up)
    body: 0.8,          // the thump of a body under a crash's crunch
    debris: 1,          // bits falling off after a big hit
    glass: 0.5,         // the chance a big hit breaks glass too
    land: 1,            // coming down from a jump
    hiss: 0.7,          // the player's engine wheezing and hissing when it is badly hurt ...
    hissFrom: 0.35,     // ... below this share of its armour
  },
  // the race: tyres and speed carry it, so the squeal, wind and pass-bys are full and the hurt engine is quieter
  race: {},
  // the arena: a dirt pit, eight cars always touching and guns going: mostly gravel, knocks spaced out and a little
  // quieter, little wind at its lower speeds, and the hurt engine up (staying alive is the point)
  brawl: { asphalt: 0.25, squeal: 0.8, rivals: 0.45, knock: 0.85, knockGap: 0.16, wind: 0.35, whoosh: 0.45, passSpeed: 34, hiss: 1, glass: 0.6 },
  // the zombie base: concrete and dirt in a storm, few other cars: some gravel, a softer wind under the storm's own,
  // few pass-bys, the hurt engine up
  survival: { asphalt: 0.7, squeal: 0.9, rivals: 0.5, knock: 0.9, knockGap: 0.14, wind: 0.5, whoosh: 0.35, hiss: 1 },
  waves: { asphalt: 0.8, rivals: 0.55, knockGap: 0.14, wind: 0.6, whoosh: 0.5, hiss: 1 },
};

// ---- drifting ----------------------------------------------------------------------------------------------------
// The handbrake (Space, or Drift on a phone) while steering at speed lets the back out: the car yaws faster than its
// direction of travel follows, so it slides at an angle, and most of the speed the slide would scrub off is kept.
// Steering and throttle hold the angle, steering the other way brings it back, and letting go grips up again over
// `recover`. With the wheel straight the handbrake is a brake. vehicle.js drives it; drift.js draws the smoke, the skid
// marks and the meter. Rivals only drift if their driver holds the handbrake (the town's and the base's do; racers don't).
export const DRIFT = {
  minSpeed: 34,       // voxels a second forwards for the full slide; it fades in from half this
  steerMin: 0.25,     // how far over the steering has to be (0 to 1) to start a slide rather than brake
  holdAngle: 0.12,    // radians: still sliding at least this much keeps a slide going with the wheel straight
  kickIn: 0.1,        // seconds for the back to let go
  recover: 0.45,      // seconds for the grip to come back once the handbrake is let go
  turn: 1.45,         // the car yaws this many times faster with the back out
  follow: 0.2,        // share of that yaw the direction of travel follows at once (1 would be no slide at all)
  rearGrip: 4.1,      // how fast the slide dies away with the back out, a second (the tyres' own grip is about 7)
  power: 0.25,        // full throttle loosens the back this much more, so the throttle holds the angle
  keep: 0.9,          // share of the speed the slide scrubs off that carries on along where the car points
  maxAngle: 0.95,     // radians (about 55 degrees): the most the car slides off its line, so it never spins out
  drag: 0.08,         // how hard the handbrake pulls while sliding (a full brake is 1) ...
  stop: 0.5,          // ... and with the wheel straight, when it stops the car
  // how loose each set of tyres lets the back go (rearGrip is divided by it): more is a bigger angle
  tyres: { street: 1, slicks: 0.7, offroad: 1.2, monster: 1.3 },
  // A slide held past `angle` radians charges a boost that fires when the slide ends (let go of the handbrake). The
  // longer it is held the bigger it is: three levels, reached after `at` seconds of sliding, each shown by the sparks
  // off the back wheels changing colour (`rgb`) and the meter on the HUD. A burst kicks the car forwards at once by
  // `kick` of its top speed, then gives `topK` more top speed and `accelK` more pull for `time` seconds, fading over
  // the last 0.4 s. [old: one level at 1 s and one at 2 s, no kick, 1.14 top for 0.7 / 1.4 s]
  boost: {
    angle: 0.2,         // radians off the line (about 11 degrees) for the slide to count
    slide: 0.55,        // how far out the back must be (0 to 1)
    at: [0.6, 1.4, 2.4],
    kick: [0.12, 0.2, 0.3],
    time: [0.9, 1.5, 2.2],
    topK: [1.18, 1.28, 1.4],
    accelK: [2.0, 2.4, 2.8],
    rgb: [[1, 0.85, 0.3], [1, 0.42, 0.08], [0.35, 0.62, 1]],   // yellow, orange, blue
    fov: [4, 7, 10],    // degrees the view widens for a moment as it fires
  },
  camSwing: 0.25,     // share of the slide angle the chase camera swings round towards the way the car is going ...
  camFollow: 1.8,     // ... and how much quicker it keeps up with the car while sliding (it follows at 2.6 a second)
  marks: 1100,        // skid mark pieces kept on the ground (half on phones); the oldest fade out as new ones go down
};

// ---- the desktop camera ------------------------------------------------------------------------------------------
// With the mouse captured (PC), the mouse turns the view and the guns follow it. Smart follow (Will picked it,
// 2026-11-25): the view turns with the car, keeping the mouse's look as a turn off the car's way, and eases back
// behind the car a moment after the mouse goes still. Phones and tablets keep their own chase camera.
export const CAM = {
  wait: 0.9,          // seconds of a still mouse before it eases back behind the car
  driftWait: 0.35,    // ... sooner in a slide, so the corner comes into view
  ramp: 0.5,          // seconds over which the ease back grows to full (a short pause barely moves the aim)
  rate: 2.2,          // how quickly it eases back, a second (doubled at a full slide)
  carry: 5,           // radians a second at most the view turns with the car (a spin after a hit doesn't whip it round)
  driftLook: 0.35,    // in a slide, extra share of the slide angle it looks into, the way the car is going
};

// ---- the buildings -----------------------------------------------------------------------------------------------
// How much punishment the buildings take, on every map. The destruction itself is Monster Mayhem's (src/sim.js, used as
// it is); these scale what the derby's cars, guns, rockets and wrecks ask of it, and how its fire and its rules for
// what still stands behave on these pages (sturdy.js). Lamp posts, bins, fences and rubble go down as easily as ever,
// and the blasts on the cars and the zombies are the same size as before. The maps' own set pieces (the barrels, the
// Hammerdown strike, the horde breaking the base's wall) are left as they were.
// [old] is the value before this block, or the town's own where the derby had none: setting every knob to it gives back
// the old feel, apart from the glancing-hit and wall-easing rules in vehicle.js.
// scraping a wall (vehicle.js wallSlide; Will, 2026-12-03, of the races: "I get stuck on the walls often"). A car that meets a
// wall at a shallow angle has its nose turned along it and slides on, losing a little; a steep hit still stops it.
// Before this a car touching a wall did not move along it at all that frame, and the grip turned it straight back in:
// on Tokyo's course a car run into the wall at 10 to 35 degrees, hands off, made almost no way along it in 2 s.
export const WALL = {
  glance: 50,       // degrees: a hit at most this far off the wall's line turns the nose along it ...
  turn: 5,          // ... at this many radians a second ...
  peel: 4,          // ... to a line this many degrees out from the wall, so it comes off it
  bounce: 0.15,     // [0.3] the share of the speed into the wall it bounces back with
  scrub: 0.3,       // on a hit, the speed along the wall drops by this times the share of its speed that went into the wall
  drag: 0.5,        // [about 0.9: 0.97 a frame] and while it scrapes along, by this share a second
};

export const BUILDINGS = {
  // driving into them (vehicle.js)
  smash: 40,        // [26] a car must meet a wall faster than this, square into it, to break through; slower it is
                    // stopped, and at a glancing angle it slides along (only its speed square into the wall counts)
  chip: 2.2,        // a car can't break into a building (keepout.js); hitting its wall faster than `smash` knocks a dent
                    // this wide in it, bigger by holeK for every voxel a second faster, and some of it falls
  hole: 3.4,        // [4.2] radius of the hole a car punches at the smash speed (times its build's ram) ...
  holeK: 0.03,      // [0.035] ... and how much bigger it gets for every voxel a second faster
  stuck: 0.6,       // [0] seconds a car can sit wedged in a wall (turned into one, shoved in) before it digs itself out
  // the guns (main.js): a round that strikes a wall knocks out the block it struck ...
  gun: 0.8,         // [1] ... in a blast this share of the gun's `wall` across (under 1: just that block) ...
  gunHit: 0.5,      // [0.7] ... this share of the time
  // explosions (sturdy.js boom): the flash, the fire, the scorch and the blast on cars and zombies are the full size;
  shell: 0.7,       // [1] rockets, shells and mines break buildings out to this share of their reach ...
  wreck: 0.5,       // [1] ... and a wrecked car's blast out to this share
  fuel: 0.7,        // [1] ... and what goes up by itself (fuel tanks, propane, drums, the base's helicopters and tanks)
  tough: 1.5,       // [1] the blocks at the edge of that reach hold this many times as well as in the town's explosions
  glass: 0.7,       // [1] windows burst out to this share of the town's reach
  ignite: 0.5,      // [1] an explosion starts this share of the fires the town's would
  // what still stands (the town's support rules, src/sim.js checkBody)
  slack: 5,         // [0] a wall bridges a hole this many blocks wider each side than the town's own 4 before what is
                    // over the hole falls (a car-sized hole no longer drops the strip of wall over it to the roof)
  carry: 0.7,       // [1] a storey counts as needing this share of the load-bearing blocks it was built with: it gives
                    // way with about 68% of them gone at one height (the town's: 55%)
  // fire
  spread: 0.35,     // [1] how readily fire spreads from block to block, as a share of the town's
  burnCap: 2000,    // [5000] the most blocks alight at once
  char: 0.8,        // [about 0.5] share of the burnt-through walls, floors and roofs left standing as charred blocks
};

// ---- the round -------------------------------------------------------------------------------------------------
// No time limit yet. Waves: each wave sends `count` rivals; when they are all wrecked there is a break (time for the
// garage) and then the next comes.
export const ROUND = {
  waves: [{ count: 3 }, { count: 4 }, { count: 5 }, { count: 6 }, { count: 8 }],
  breakTime: 9,       // seconds between waves
  respawnPlayer: 4,   // seconds after the player is wrecked before the next car
  wreckStays: 18,     // seconds a wreck lies in the street before it crumbles
  timeLimit: 0,       // seconds; 0 for none (timed battles come later)
};

// ---- rival drivers -----------------------------------------------------------------------------------------------
export const AI = {
  see: 230,           // how far they can spot a target
  shoot: 190,         // how far they open fire from
  aimErr: 4.2,        // voxels of wobble in their aim
  dmg: 0.4,           // their guns do this share of the damage the player's do (so a wave is a fair fight)
  hp: 0.75,           // and their cars have this share of the health the same build gives the player
  ram: 0.6,           // and their rams hurt the player this much of what the player's hurt them
  turretTurn: 3.2,    // radians a second their guns can swing
  reaction: 0.45,     // seconds before they start shooting at a target they have just seen
  infight: 0.25,      // share of the time a rival picks on another rival instead of the player
  ramRange: 46,       // closer than this they floor it and ram
  mend: 0.45,         // below this share of their health they make for a repair kit, on maps that have them (pickups.js)
  view: 0.95,         // they only shoot at what is in front of them: this far either side of straight ahead (radians;
                      // about what the player's camera shows), or ...
  close: 22,          // ... closer than this, where a car alongside is in plain sight anyway
};

// ---- the arena's difficulty (modes/brawl.js, picked on the start card like the race's) ----------------------------
// Each level scales the rivals' AI numbers above: `aim` their wobble, `reaction` how long they take to open fire,
// `view` how wide they look, `dmg` / `hp` / `ram` what their guns do, how much armour they get and how hard they ram,
// `turn` how fast their guns swing round. `prize` scales the scrap for the place.
export const BRAWL_LEVELS = {
  easy: { name: 'Easy', aim: 1.7, reaction: 2, view: 0.75, dmg: 0.65, hp: 0.8, ram: 0.7, turn: 0.6, prize: 0.75,
    note: 'Easy: the rivals are slow on the trigger, miss a lot and break sooner.' },
  normal: { name: 'Normal', aim: 1, reaction: 1, view: 1, dmg: 1, hp: 1, ram: 1, turn: 1, prize: 1, note: '' },
  hard: { name: 'Hard', aim: 0.55, reaction: 0.55, view: 1.2, dmg: 1.35, hp: 1.3, ram: 1.25, turn: 1.4, prize: 1.5,
    note: 'Hard: the rivals shoot straight, hit hard and take more to wreck. Pays 1.5x.' },
};
const AI0 = { ...AI };
// set the rivals' numbers for a level (the arena calls it as the match starts; every other mode leaves them as they are)
// a new player's very first round (main.js firstVisit): gentler than Easy, so the first three minutes are wrecks, not
// being wrecked (Will, 2026-11-25). Not on the stage select; the results card calls it Easy. It pays like Normal.
export const BRAWL_FIRST = { name: 'Easy', aim: 2.6, reaction: 3.2, view: 0.6, dmg: 0.4, hp: 0.6, ram: 0.5, turn: 0.45, prize: 1, note: '' };
export function useAILevel(L) {
  AI.aimErr = AI0.aimErr * L.aim; AI.reaction = AI0.reaction * L.reaction; AI.view = AI0.view * L.view;
  AI.dmg = AI0.dmg * L.dmg; AI.hp = AI0.hp * L.hp; AI.ram = AI0.ram * L.ram; AI.turretTurn = AI0.turretTurn * L.turn;
}

// ---- zombie survival's difficulty (modes/survival.js) ----------------------------------------------------------
// `count` scales how many of the dead there are on the base at once, `rate` how fast they come in, `speed` their pace,
// `dmg` how hard they claw, `breach` how long until they break through the walls. `prize` scales the scrap at the end.
// Each level keeps its own best time.
export const SURVIVAL_LEVELS = {
  easy: { name: 'Easy', count: 0.7, rate: 0.7, speed: 0.85, dmg: 0.55, breach: 1.5, prize: 0.75,
    note: 'Easy: fewer of them, slower, weaker claws, and the walls hold longer.' },
  normal: { name: 'Normal', count: 1, rate: 1, speed: 1, dmg: 1, breach: 1, prize: 1, note: '' },
  hard: { name: 'Hard', count: 1.25, rate: 1.35, speed: 1.12, dmg: 1.45, breach: 0.7, prize: 1.5,
    note: 'Hard: more of them, faster, clawing harder, and the walls come down sooner. Pays 1.5x.' },
};

// ---- the race's difficulty (modes/race.js, picked on the start card) ---------------------------------------------
// The rivals' cars are tuned to the player's own, the way the big racing games fill a race with cars of the player's
// class: what the player bought changes how they win, not whether there is a race. Each rival gets the top speed and
// pull of the player's car times `speed` (and its grid slot's share of `spread`, the front of the grid quickest), and
// the same turning. How well they drive: `pace` is the share of top speed they hold down a straight (a range: each
// rival draws its own), `grip` how near their car's limit they take a bend, `brake` how hard they count on braking
// (voxels a second, a second: the cars can do about twice 150, so more is later braking). `ease` is the most a rival far
// ahead of the player backs off, `push` the most one far behind finds (the catch-up: none on Hard). `aim` scales the
// wobble in their aim, `prize` the scrap for the place.
export const RACE = {
  levels: {
    easy: { name: 'Easy', speed: 0.92, pace: [0.92, 0.95], grip: [0.76, 0.81], brake: 135, ease: 0.12, push: 0.03, aim: 1.35, prize: 0.75,
      note: 'The rivals\' cars are a bit slower than yours.' },
    normal: { name: 'Normal', speed: 1.0, pace: [0.965, 0.995], grip: [0.83, 0.88], brake: 150, ease: 0.07, push: 0.05, aim: 1, prize: 1,
      note: 'The rivals\' cars are tuned to about yours: some quicker, some slower.' },
    hard: { name: 'Hard', speed: 1.05, pace: [0.99, 1.0], grip: [0.89, 0.93], brake: 165, ease: 0, push: 0, aim: 0.75, prize: 1.5,
      note: 'The rivals\' cars are quicker than yours and driven hard. No catch-up. Pays 1.5x.' },
  },
  spread: [0.04, 0.02, 0, -0.02, -0.04],   // the rivals' grid slots, front to back
  // slipstream, for every car: tucked in behind another within `reach` voxels and `width` across, above `min` speed,
  // up to this much more top speed (`topK`) and pull (`accelK`), most when close behind
  slip: { reach: 40, width: 7, min: 40, topK: 0.06, accelK: 0.3 },
};
