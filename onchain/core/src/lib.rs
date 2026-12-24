//! ONE MORE BLOCK: the complete rules of the game.
//!
//! This crate is compiled twice from the same source: to WASM, where it runs
//! the fight you see, and to SBF, where X1 re-runs the same inputs and arrives
//! at the same score. Everything is integer maths over one flat `Game` struct,
//! so both sides end every tick with byte-identical state.
//!
//! X1 charges 10 lamports per requested compute unit, so instructions are money:
//! enemies think once every 4 ticks, distances are compared as boxes before
//! squares, vectors are normalised without a square root, and throwing stars
//! home on a target instead of testing every enemy.
#![cfg_attr(not(test), no_std)]

pub const TPS: u32 = 30;
/// One world unit in fixed point.
pub const U: i32 = 1024;
pub const ARENA: i32 = 20 * U;
pub const MAX_E: usize = 96;
pub const MAX_S: usize = 12;
pub const MAX_B: usize = 20;
pub const MAX_X: usize = 8;
pub const UPS: usize = 16;
/// A wave that drags on past this ends without a clear bonus.
pub const WAVE_CAP: u16 = 1350;
pub const BOSS_EVERY: u8 = 5;
pub const COMBO_TIME: u8 = 75;

pub mod phase {
    pub const DRAFT: u8 = 0;
    pub const FIGHT: u8 = 1;
    pub const DEAD: u8 = 2;
    pub const BANKED: u8 = 3;
}
pub mod kind {
    pub const GRUNT: u8 = 0;
    pub const RUNNER: u8 = 1;
    pub const ARCHER: u8 = 2;
    pub const BRUTE: u8 = 3;
    pub const BOMBER: u8 = 4;
    pub const SHADOW: u8 = 5;
    pub const TIMEOUT: u8 = 6;
}
pub mod st {
    pub const SPAWN: u8 = 0;
    pub const CHASE: u8 = 1;
    pub const WIND: u8 = 2;
    pub const ACT: u8 = 3;
    pub const REST: u8 = 4;
    pub const STUN: u8 = 5;
}
pub mod up {
    pub const EDGE: usize = 0;
    pub const STEP: usize = 1;
    pub const WIND: usize = 2;
    pub const BREATH: usize = 3;
    pub const ARC: usize = 4;
    pub const FAN: usize = 5;
    pub const HANDS: usize = 6;
    pub const PIERCE: usize = 7;
    pub const STORM: usize = 8;
    pub const EMBER: usize = 9;
    pub const TABI: usize = 10;
    pub const GI: usize = 11;
    pub const VAMP: usize = 12;
    pub const ZEN: usize = 13;
    pub const RICE: usize = 14;
    pub const ORBIT: usize = 15;
    // One-wave techniques fill slots after permanent upgrades run out.
    pub const GUARD: usize = 16;
    pub const FURY: usize = 17;
    pub const BOUNTY: usize = 18;
}
/// Things that happened, for the renderer. The on-chain build discards them.
pub mod ev {
    pub const DASH: u8 = 1;
    pub const KILL: u8 = 2;
    pub const HIT: u8 = 3;
    pub const HURT: u8 = 4;
    pub const THROW: u8 = 5;
    pub const ZAP: u8 = 6;
    pub const BOOM: u8 = 7;
    pub const WAVE_CLEAR: u8 = 8;
    pub const DEATH: u8 = 9;
    pub const HEAL: u8 = 10;
    pub const SHOT: u8 = 11;
    pub const DASH_END: u8 = 12;
    pub const COUNTER: u8 = 13;
    pub const SLAM: u8 = 14;
    pub const BOSS: u8 = 15;
    pub const SPAWN: u8 = 16;
    pub const COMBO_LOST: u8 = 17;
}

pub trait Sink {
    #[inline(always)]
    fn ev(&mut self, _k: u8, _x: i32, _y: i32, _a: i32) {}
}
pub struct Quiet;
impl Sink for Quiet {}

/// Input byte: low 6 bits are a heading (0 = none, 1..=32 = compass), bit 6 dashes.
pub const DASH_BIT: u8 = 64;

/// 32 headings, unit length = 1024.
pub static DIRS: [(i16, i16); 32] = [
    (1024, 0),
    (1004, 200),
    (946, 392),
    (851, 569),
    (724, 724),
    (569, 851),
    (392, 946),
    (200, 1004),
    (0, 1024),
    (-200, 1004),
    (-392, 946),
    (-569, 851),
    (-724, 724),
    (-851, 569),
    (-946, 392),
    (-1004, 200),
    (-1024, 0),
    (-1004, -200),
    (-946, -392),
    (-851, -569),
    (-724, -724),
    (-569, -851),
    (-392, -946),
    (-200, -1004),
    (0, -1024),
    (200, -1004),
    (392, -946),
    (569, -851),
    (724, -724),
    (851, -569),
    (946, -392),
    (1004, -200),
];

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Enemy {
    pub x: i32,
    pub y: i32,
    pub vx: i16,
    pub vy: i16,
    pub ax: i16,
    pub ay: i16,
    pub hp: i16,
    pub kind: u8,
    pub st: u8,
    /// Ticks left in the current state (counted down 4 at a time).
    pub t: u8,
    /// Id of the last dash that cut this enemy, so one dash cuts once.
    pub cut: u8,
    pub cd: u8,
    pub lunges: u8,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Star {
    pub x: i32,
    pub y: i32,
    pub target: u8,
    /// Hits left; 0 = slot free.
    pub life: u8,
    pub ttl: u8,
    pub pad: u8,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Bullet {
    pub x: i32,
    pub y: i32,
    pub vx: i16,
    pub vy: i16,
    pub ttl: u8,
    pub source: u8,
    pub pad: [u8; 2],
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Blast {
    pub x: i32,
    pub y: i32,
    pub r: i16,
    pub dmg: i16,
    /// Ticks until it goes off; 0 = slot free.
    pub t: u8,
    pub hurts: u8,
    pub pad: [u8; 2],
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Game {
    pub rng: u64,
    pub score: u32,
    pub tick: u32,
    pub kills: u32,
    pub px: i32,
    pub py: i32,
    pub wave_tick: u16,
    pub combo: u16,
    pub best_combo: u16,
    /// Enemies still to arrive this wave.
    pub left: u16,
    pub alive: u16,
    /// Dash kills toward Red Thirst. MAX means the heal was used this wave.
    pub blood: u16,
    pub wave: u8,
    pub phase: u8,
    pub face: u8,
    pub hearts: u8,
    pub max_hearts: u8,
    pub dash_t: u8,
    pub dash_dir: u8,
    pub dash_id: u8,
    pub dash_kills: u8,
    pub charges: u8,
    pub recharge: u8,
    pub iframes: u8,
    pub combo_t: u8,
    pub star_cd: u8,
    pub spawn_cd: u8,
    pub hi: u8,
    pub wave_hits: u8,
    pub shock: u8,
    pub killer: u8,
    pub boss_up: u8,
    pub cards: [u8; 4],
    pub technique: u8,
    pub guard: u8,
    pub pad: [u8; 2],
    pub ups: [u8; UPS],
    /// The reigning champion's build. Their shadow fights with it.
    pub boss: [u8; UPS],
    pub e: [Enemy; MAX_E],
    pub s: [Star; MAX_S],
    pub b: [Bullet; MAX_B],
    pub x: [Blast; MAX_X],
}

const _: () = assert!(core::mem::size_of::<Enemy>() == 24);
const _: () = assert!(core::mem::size_of::<Star>() == 12);
const _: () = assert!(core::mem::size_of::<Bullet>() == 16);
const _: () = assert!(core::mem::size_of::<Blast>() == 16);
const _: () = assert!(core::mem::size_of::<Game>() % 8 == 0);
pub const GAME_SIZE: usize = core::mem::size_of::<Game>();

// ------------------------------------------------------------------ maths

/// Length of (dx, dy) to within about 4%, with no square root.
#[inline(always)]
fn len(dx: i32, dy: i32) -> u64 {
    let a = dx.unsigned_abs() as u64;
    let b = dy.unsigned_abs() as u64;
    let (hi, lo) = if a > b { (a, b) } else { (b, a) };
    (hi * 123 + lo * 51) >> 7
}

/// a * m / d with the sign handled by hand (SBF has no signed divide).
#[inline(always)]
fn scale(a: i32, m: i32, d: u64) -> i32 {
    let p = a as i64 * m as i64;
    if p < 0 {
        -(((-p) as u64 / d) as i32)
    } else {
        (p as u64 / d) as i32
    }
}

#[inline(always)]
fn within(dx: i32, dy: i32, r: i32) -> bool {
    if dx > r || dx < -r || dy > r || dy < -r {
        return false;
    }
    let (x, y, r) = (dx as i64, dy as i64, r as i64);
    x * x + y * y < r * r
}

/// Keep a point inside a disc.
#[inline(always)]
fn clamp_disc(x: &mut i32, y: &mut i32, r: i32) {
    let (a, b) = (*x as i64, *y as i64);
    let n = (a * a + b * b) as u64;
    if n > (r as i64 * r as i64) as u64 {
        let g = len(*x, *y).max(1);
        let l = (g + n / g) / 2; // one Newton step: under 0.1% error
        *x = scale(*x, r, l);
        *y = scale(*y, r, l);
    }
}

#[inline(always)]
pub fn mix(mut z: u64) -> u64 {
    z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
    z ^ (z >> 31)
}

#[inline(always)]
fn word(b: &[u8; 32], i: usize) -> u64 {
    let mut w = [0u8; 8];
    w.copy_from_slice(&b[i * 8..i * 8 + 8]);
    u64::from_le_bytes(w)
}

/// Fold a block hash and a run address into one seed.
pub fn seed_from(hash: &[u8; 32], run: &[u8; 32], salt: u64) -> u64 {
    let mut z = salt.wrapping_mul(0x9e37_79b9_7f4a_7c15);
    for i in 0..4 {
        z = mix(z ^ word(hash, i));
        z = mix(z.wrapping_add(word(run, i)));
    }
    z
}

const HP: [i16; 6] = [8, 8, 10, 40, 6, 30];
const SPEED: [i32; 6] = [92, 136, 82, 58, 123, 112];
const POINTS: [u32; 6] = [10, 15, 20, 60, 15, 1000];
const REACH: [i32; 6] = [740, 700, 700, 1150, 700, 900];

impl Game {
    /// A fresh run: draft first, then wave 1. `self` may hold any bytes.
    pub fn init(&mut self, champion: &[u8; UPS]) {
        // SAFETY: Game is plain old data; all-zero bytes are a valid value.
        unsafe { core::ptr::write_bytes(self as *mut Game as *mut u8, 0, GAME_SIZE) };
        self.hearts = 4;
        self.max_hearts = 4;
        self.phase = phase::DRAFT;
        self.face = 25;
        self.boss = *champion;
    }

    #[inline(always)]
    fn roll(&mut self) -> u32 {
        self.rng = self.rng.wrapping_add(0x9e37_79b9_7f4a_7c15);
        (mix(self.rng) >> 32) as u32
    }

    #[inline(always)]
    pub fn max_charges(&self) -> u8 {
        2 + self.ups[up::WIND]
    }
    #[inline(always)]
    pub fn recharge_time(&self) -> u8 {
        [45, 36, 29, 23][(self.ups[up::BREATH] & 3) as usize]
    }
    #[inline(always)]
    pub fn slash_r(&self) -> i32 {
        1380 + 290 * self.ups[up::ARC] as i32
    }
    #[inline(always)]
    pub fn combo_time(&self) -> u8 {
        COMBO_TIME + 25 * self.ups[up::ZEN]
    }
    /// Score multiplier in tenths: x1.0 rising to x8.0 at a 140 combo.
    #[inline(always)]
    pub fn mult10(&self) -> u32 {
        10 + (self.combo as u32).min(140) / 2
    }

    // -------------------------------------------------------------- draft

    /// Deal three cards deterministically from the supplied seed.
    pub fn deal(&mut self, seed: u64) {
        self.rng = seed;
        let mut n = 0usize;
        let mut taken = 0u32;
        let mut guard = 0;
        while n < 3 && guard < 64 {
            guard += 1;
            let r = self.roll();
            let id = (r & 15) as usize;
            if taken & (1 << id) != 0 {
                continue;
            }
            if id == up::RICE {
                if self.hearts >= self.max_hearts {
                    continue;
                }
            } else if self.ups[id] >= 3 {
                continue;
            }
            taken |= 1 << id;
            // one card in nine is gold and counts twice
            let gold = (r >> 8) % 9 == 0 && id != up::RICE && self.ups[id] < 2;
            self.cards[n] = id as u8 | if gold { 128 } else { 0 };
            n += 1;
        }
        while n < 3 {
            self.cards[n] = (up::GUARD + (n + self.wave as usize) % 3) as u8;
            n += 1;
        }
    }

    /// Take a dealt card. The program adds the latest available hash to seed the wave.
    pub fn pick(&mut self, choice: usize, fresh: u64) -> bool {
        if self.phase != phase::DRAFT || choice > 2 {
            return false;
        }
        let c = self.cards[choice];
        let id = (c & 127) as usize;
        let n = if c & 128 != 0 { 2 } else { 1 };
        self.technique = 0;
        self.guard = 0;
        if id >= UPS {
            self.technique = id as u8;
            self.guard = (id == up::GUARD) as u8;
        } else if id == up::RICE {
            self.hearts = (self.hearts + 2).min(self.max_hearts);
        } else {
            self.ups[id] = (self.ups[id] + n).min(3);
            if id == up::GI {
                self.max_hearts += n;
                self.hearts += n;
            }
        }
        self.rng = mix(self.rng ^ fresh);
        self.start_wave();
        true
    }

    /// Walk away with everything earned so far.
    pub fn bank(&mut self) -> bool {
        if self.phase != phase::DRAFT || self.wave == 0 {
            return false;
        }
        self.phase = phase::BANKED;
        true
    }

    fn start_wave(&mut self) {
        self.wave = self.wave.saturating_add(1);
        self.phase = phase::FIGHT;
        self.wave_tick = 0;
        self.wave_hits = 0;
        if self.blood == u16::MAX {
            self.blood = 0;
        }
        self.left = 12 + 7 * (self.wave as u16).min(24);
        self.spawn_cd = 12;
        self.charges = self.max_charges();
        self.recharge = 0;
        self.dash_t = 0;
        self.iframes = 20;
        self.star_cd = 30;
        self.shock = 0;
        self.alive = 0;
        // a wave that timed out can leave stragglers behind
        for e in self.e[..self.hi as usize].iter_mut() {
            e.hp = 0;
        }
        self.hi = 0;
        self.cards = [0; 4];
        self.boss_up = if self.wave % BOSS_EVERY == 0 { 1 } else { 0 };
        for s in self.s.iter_mut() {
            s.life = 0;
        }
        for b in self.b.iter_mut() {
            b.ttl = 0;
        }
        for x in self.x.iter_mut() {
            x.t = 0;
        }
    }

    // --------------------------------------------------------------- step

    pub fn step<S: Sink>(&mut self, input: u8, s: &mut S) {
        if self.phase != phase::FIGHT {
            return;
        }
        self.tick += 1;
        self.wave_tick += 1;
        self.move_player(input, s);
        self.spawn(s);
        self.enemies(s);
        self.stars(s);
        self.shots(s);
        self.blasts(s);

        if self.hearts == 0 {
            // dying costs half of what you had not banked
            self.phase = phase::DEAD;
            self.score /= 2;
            s.ev(ev::DEATH, self.px, self.py, self.killer as i32);
            return;
        }
        if self.combo_t > 0 {
            self.combo_t -= 1;
            if self.combo_t == 0 {
                s.ev(ev::COMBO_LOST, self.px, self.py, self.combo as i32);
                self.combo = 0;
            }
        }
        let cleared = self.left == 0 && self.alive == 0 && self.boss_up == 0;
        if cleared || self.wave_tick >= WAVE_CAP {
            if cleared {
                let speed = (WAVE_CAP - self.wave_tick) as u32 / 4;
                let reward = 100 * self.wave as u32 + speed;
                self.score = self.score.saturating_add(if self.technique == up::BOUNTY as u8 {
                    reward * 3
                } else {
                    reward
                });
                if self.wave_hits == 0 && self.hearts < self.max_hearts {
                    self.hearts += 1; // flawless wave
                    s.ev(ev::HEAL, self.px, self.py, 1);
                }
            }
            self.phase = phase::DRAFT;
            s.ev(ev::WAVE_CLEAR, self.px, self.py, self.wave_hits as i32);
        }
    }

    #[inline(always)]
    fn move_player<S: Sink>(&mut self, input: u8, s: &mut S) {
        if self.iframes > 0 {
            self.iframes -= 1;
        }
        let max = self.max_charges();
        if self.charges < max {
            if self.recharge <= 1 {
                self.charges += 1;
                self.recharge = self.recharge_time();
            } else {
                self.recharge -= 1;
            }
        }
        let head = (input & 63).min(32);
        if input & DASH_BIT != 0 && self.dash_t == 0 && self.charges > 0 {
            if self.charges == max {
                self.recharge = self.recharge_time();
            }
            self.charges -= 1;
            self.dash_dir = if head > 0 { head } else { self.face };
            self.face = self.dash_dir;
            self.dash_t = 5 + self.ups[up::STEP];
            self.dash_id = if self.dash_id == 255 { 1 } else { self.dash_id + 1 };
            self.dash_kills = 0;
            s.ev(ev::DASH, self.px, self.py, self.dash_dir as i32);
        }
        if self.dash_t > 0 {
            let (cx, cy) = DIRS[((self.dash_dir - 1) & 31) as usize];
            self.px += (cx as i32 * 9) >> 3;
            self.py += (cy as i32 * 9) >> 3;
            clamp_disc(&mut self.px, &mut self.py, ARENA - U / 2);
            if self.iframes < 4 {
                self.iframes = 4;
            }
        } else if head > 0 {
            let (cx, cy) = DIRS[((head - 1) & 31) as usize];
            let v = 225 + 24 * self.ups[up::TABI] as i32;
            self.px += (cx as i32 * v) >> 10;
            self.py += (cy as i32 * v) >> 10;
            self.face = head;
            clamp_disc(&mut self.px, &mut self.py, ARENA - U / 2);
        }
    }

    // ------------------------------------------------------------ spawner

    fn spawn<S: Sink>(&mut self, s: &mut S) {
        if self.boss_up == 1 && self.wave_tick >= 60 {
            let d = DIRS[(self.roll() & 31) as usize];
            let (mut x, mut y) = (self.px + d.0 as i32 * 9, self.py + d.1 as i32 * 9);
            clamp_disc(&mut x, &mut y, ARENA - 2 * U);
            if self.put(kind::SHADOW, x, y) {
                self.boss_up = 2;
                s.ev(ev::BOSS, x, y, 0);
            }
        }
        if self.left == 0 {
            return;
        }
        if self.alive < 5 && self.spawn_cd > 6 {
            self.spawn_cd = 6; // never leave the player waiting for someone to fight
        }
        if self.spawn_cd > 0 {
            self.spawn_cd -= 1;
            return;
        }
        let cap = (22 + 7 * self.wave as u16).min(MAX_E as u16 - 2);
        if self.alive >= cap {
            return;
        }
        self.spawn_cd = 44 - (2 * self.wave.min(14));
        let r = self.roll();
        let k = self.choose((r >> 16) % 100);
        let mut n = 3 + (r & 0xff) % (3 + self.wave as u32 / 2).min(8);
        if k == kind::BRUTE || k == kind::ARCHER {
            n = 1 + self.wave as u32 / 6;
        }
        let d = DIRS[((r >> 8) & 31) as usize];
        let dist = 9 + ((r >> 13) & 3) as i32;
        let (mut x, mut y) = (self.px + d.0 as i32 * dist, self.py + d.1 as i32 * dist);
        let edge = ARENA - 2 * U;
        if !within(x, y, edge) {
            x = self.px - d.0 as i32 * dist;
            y = self.py - d.1 as i32 * dist;
            clamp_disc(&mut x, &mut y, edge);
        }
        // packs arrive as a rank (dash along it) or a knot (dash through it)
        let rank = r & (1 << 28) != 0;
        s.ev(ev::SPAWN, x, y, k as i32);
        for i in 0..n {
            if self.left == 0 {
                break;
            }
            let (ox, oy) = if rank {
                let o = (i as i32 - n as i32 / 2) * 9;
                ((-(d.1 as i32) * o) >> 3, (d.0 as i32 * o) >> 3)
            } else {
                let q = self.roll();
                ((q & 4095) as i32 - 2048, ((q >> 12) & 4095) as i32 - 2048)
            };
            if !self.put(k, x + ox, y + oy) {
                break;
            }
            self.left -= 1;
        }
    }

    fn choose(&self, r: u32) -> u8 {
        let w = self.wave;
        if w >= 5 && r < 7 {
            return kind::BRUTE;
        }
        if w >= 4 && r < 20 {
            return kind::ARCHER;
        }
        if w >= 3 && r < 36 {
            return kind::BOMBER;
        }
        if w >= 2 && r < 62 {
            return kind::RUNNER;
        }
        kind::GRUNT
    }

    fn put(&mut self, k: u8, x: i32, y: i32) -> bool {
        let mut i = 0usize;
        while i < MAX_E && self.e[i].hp > 0 {
            i += 1;
        }
        if i == MAX_E {
            return false;
        }
        let w = self.wave as i32;
        let mut hp = HP[k as usize] as i32;
        if k == kind::SHADOW {
            let mut n = 0i32;
            for u in self.boss.iter() {
                n += *u as i32;
            }
            hp += 3 * n + 14 * w;
        } else {
            // Retain a reliable source of resets while runners get tougher.
            let start = if k == kind::GRUNT { 8 } else { 5 };
            hp = hp * (16 + 3 * (w - start).max(0)) / 16;
        }
        self.e[i] = Enemy {
            x,
            y,
            vx: 0,
            vy: 0,
            ax: 0,
            ay: 0,
            hp: hp.min(30_000) as i16,
            kind: k,
            st: st::SPAWN,
            t: 20,
            cut: 0,
            cd: 6 + (i as u8 & 7),
            lunges: 0,
        };
        if i as u8 >= self.hi {
            self.hi = i as u8 + 1;
        }
        self.alive += 1;
        true
    }

    // ------------------------------------------------------------ enemies

    fn enemies<S: Sink>(&mut self, s: &mut S) {
        let (px, py, tick) = (self.px, self.py, self.tick);
        let dashing = self.dash_t > 0;
        let slash = self.slash_r();
        let ring =
            if self.ups[up::ORBIT] > 0 && tick % 10 == 0 { 2300 + 250 * self.ups[up::ORBIT] as i32 } else { 0 };
        let shock = if self.shock > 0 { 3 * U + 512 } else { 0 };
        self.shock = 0;
        // widest thing that could matter this tick, for the cheap box test
        let mut box_r = if dashing { slash } else { 1300 };
        box_r = box_r.max(ring).max(shock);
        let vulnerable = self.iframes == 0;
        let hi = self.hi as usize;
        let ep = self.e.as_mut_ptr();
        let mut touched = 255u8;

        for i in 0..hi {
            // SAFETY: i < hi <= MAX_E, and nothing else holds a reference here.
            let e = unsafe { &mut *ep.add(i) };
            if e.hp <= 0 {
                continue;
            }
            e.x += e.vx as i32;
            e.y += e.vy as i32;
            if (i as u32 + tick) & 3 == 0 {
                self.think(i, px, py, s);
            }
            let e = unsafe { &mut *ep.add(i) };
            let dx = e.x - px;
            if dx > box_r || dx < -box_r {
                continue;
            }
            let dy = e.y - py;
            if dy > box_r || dy < -box_r {
                continue;
            }
            if e.hp <= 0 {
                continue;
            }
            if dashing && e.cut != self.dash_id && within(dx, dy, slash) {
                e.cut = self.dash_id;
                let dmg = 10 + 6 * self.ups[up::EDGE] as i32 + 12 * (self.technique == up::FURY as u8) as i32;
                self.strike(i, dmg, true, s);
                continue;
            }
            if shock > 0 && e.kind != kind::SHADOW && within(dx, dy, shock) {
                let l = len(dx, dy).max(1);
                e.vx = scale(dx, 300, l) as i16;
                e.vy = scale(dy, 300, l) as i16;
                e.st = st::STUN;
                e.t = 12;
                continue;
            }
            if ring > 0 && within(dx, dy, ring) {
                let dmg = 3 * self.ups[up::ORBIT] as i32;
                self.strike(i, dmg, false, s);
                if unsafe { (*ep.add(i)).hp } <= 0 {
                    continue;
                }
            }
            if vulnerable && (e.st == st::CHASE || e.st == st::ACT) {
                let r = REACH[e.kind as usize] + if e.st == st::ACT { 200 } else { 0 };
                if within(dx, dy, r) {
                    touched = e.kind;
                }
            }
        }
        if touched != 255 {
            self.hurt(touched, s);
        }
        if dashing {
            self.dash_t -= 1;
            if self.dash_t == 0 {
                self.end_dash(s);
            }
        }
        // let the watermark fall so quiet moments are cheap to verify
        while self.hi > 0 && self.e[self.hi as usize - 1].hp <= 0 {
            self.hi -= 1;
        }
    }

    fn end_dash<S: Sink>(&mut self, s: &mut S) {
        if self.dash_kills > 0 && self.charges < self.max_charges() {
            self.charges += 1; // a killing dash pays for itself
        }
        let em = self.ups[up::EMBER] as i32;
        if em > 0 {
            self.blast(self.px, self.py, 2000 + 450 * em, 7 * em, 1, false);
        }
        s.ev(ev::DASH_END, self.px, self.py, self.dash_kills as i32);
    }

    /// One enemy decides what to do. Called every 4th tick per enemy.
    fn think<S: Sink>(&mut self, i: usize, px: i32, py: i32, s: &mut S) {
        let mut e = self.e[i];
        e.t = e.t.saturating_sub(4);
        if e.kind != kind::SHADOW && e.cd > 0 {
            e.cd -= 1;
        }
        let dx = px - e.x;
        let dy = py - e.y;
        let l = len(dx, dy).max(1);
        let k = e.kind as usize;
        let v = SPEED[k] + (SPEED[k] * (self.wave as i32).min(24)) / 42;

        match e.st {
            st::CHASE => {
                let mut sp = v;
                match e.kind {
                    kind::RUNNER if l < 4600 && e.cd == 0 => {
                        e.ax = scale(dx, 420, l) as i16;
                        e.ay = scale(dy, 420, l) as i16;
                        self.wind(&mut e, 12);
                    }
                    kind::BRUTE if l < 3000 => self.wind(&mut e, 28),
                    kind::BOMBER if l < 1900 => self.wind(&mut e, 16),
                    kind::ARCHER => {
                        if l < 11 * 1024 && e.cd == 0 {
                            e.ax = scale(dx, 250, l) as i16;
                            e.ay = scale(dy, 250, l) as i16;
                            self.wind(&mut e, 20);
                        } else if l < 6 * 1024 {
                            sp = -v;
                        } else if l < 9 * 1024 {
                            sp = 0;
                        }
                    }
                    kind::SHADOW if e.t == 0 && l < 11 * 1024 => {
                        // the first shadow lunges once; later ones chain like you do
                        e.lunges = (self.wave / 5 - 1).min(1 + self.boss[up::WIND]);
                        e.ax = scale(dx, 1000, l) as i16;
                        e.ay = scale(dy, 1000, l) as i16;
                        self.wind(&mut e, 24);
                    }
                    _ => {}
                }
                if e.st == st::CHASE {
                    let (mut vx, mut vy) = (scale(dx, sp, l), scale(dy, sp, l));
                    // shove off one rotating neighbour: O(n) crowd spacing
                    let j = i + 1 + ((self.tick >> 2) & 7) as usize;
                    if j < self.hi as usize {
                        let o = &self.e[j];
                        let (ox, oy) = (e.x - o.x, e.y - o.y);
                        if o.hp > 0 && ox < 900 && ox > -900 && oy < 900 && oy > -900 {
                            vx += if ox >= 0 { 70 } else { -70 };
                            vy += if oy >= 0 { 70 } else { -70 };
                        }
                    }
                    e.vx = vx as i16;
                    e.vy = vy as i16;
                }
            }
            st::WIND => {
                if e.t == 0 {
                    match e.kind {
                        kind::RUNNER => {
                            e.vx = e.ax;
                            e.vy = e.ay;
                            e.st = st::ACT;
                            e.t = 12;
                        }
                        kind::ARCHER => {
                            self.shoot(e.x, e.y, e.ax, e.ay, e.kind, s);
                            e.cd = 22;
                            e.st = st::REST;
                            e.t = 8;
                        }
                        kind::BRUTE => {
                            s.ev(ev::SLAM, e.x, e.y, 3300);
                            if self.iframes == 0 && within(dx, dy, 3300) {
                                self.hurt(kind::BRUTE, s);
                            }
                            e.st = st::REST;
                            e.t = 28;
                        }
                        kind::BOMBER => {
                            e.hp = 0;
                            self.alive -= 1;
                            self.blast(e.x, e.y, 2700, 20, 1, true);
                        }
                        _ => {
                            e.vx = e.ax;
                            e.vy = e.ay;
                            e.st = st::ACT;
                            e.t = 8 + 4 * (self.boss[up::STEP] > 1) as u8;
                            s.ev(ev::DASH, e.x, e.y, 100);
                        }
                    }
                }
            }
            st::ACT => {
                if e.t == 0 {
                    e.vx = 0;
                    e.vy = 0;
                    if e.kind == kind::SHADOW {
                        clamp_disc(&mut e.x, &mut e.y, ARENA - U);
                        if e.lunges > 0 {
                            e.lunges -= 1;
                            e.ax = scale(dx, 1000, l) as i16;
                            e.ay = scale(dy, 1000, l) as i16;
                            self.wind(&mut e, 16);
                        } else {
                            // a fan of blades, then a breather you can punish
                            let n = 3 + 2 * self.boss[up::FAN] as i32;
                            for q in 0..n {
                                let o = q - n / 2;
                                let ax = scale(dx, 230, l) - scale(dy, 48 * o, l);
                                let ay = scale(dy, 230, l) + scale(dx, 48 * o, l);
                                self.shoot(e.x, e.y, ax as i16, ay as i16, e.kind, s);
                            }
                            e.st = st::REST;
                            e.t = 40 + 4 * (self.wave / 5).min(4);
                        }
                    } else {
                        e.st = st::REST;
                        e.t = 16;
                        e.cd = 10;
                    }
                }
            }
            _ => {
                // SPAWN, REST and STUN all just run out
                if e.st == st::STUN {
                    e.vx -= e.vx / 3;
                    e.vy -= e.vy / 3;
                }
                if e.t == 0 {
                    e.st = st::CHASE;
                    e.t = if e.kind == kind::SHADOW { 24 } else { 0 };
                }
            }
        }
        self.e[i] = e;
    }

    #[inline(always)]
    fn wind(&self, e: &mut Enemy, t: u8) {
        if e.kind == kind::SHADOW {
            e.cd = t;
        }
        e.st = st::WIND;
        e.t = t;
        e.vx = 0;
        e.vy = 0;
    }

    // ------------------------------------------------------------- damage

    /// Hurt an enemy. `cut` marks a dash hit, the only kind that refunds.
    fn strike<S: Sink>(&mut self, i: usize, dmg: i32, cut: bool, s: &mut S) {
        let e = &mut self.e[i];
        if e.hp <= 0 {
            return;
        }
        let winding = e.st == st::WIND;
        let mut dmg = dmg;
        if e.kind == kind::SHADOW && cut && e.st == st::REST {
            dmg *= 2; // caught catching its breath
            self.charges = self.max_charges().min(self.charges.saturating_add(1));
        }
        let e = &mut self.e[i];
        e.hp = (e.hp as i32 - dmg).max(0) as i16;
        let (x, y, k) = (e.x, e.y, e.kind);
        if e.hp > 0 {
            if cut && k != kind::SHADOW && k != kind::BRUTE {
                let (dx, dy) = (x - self.px, y - self.py);
                let l = len(dx, dy).max(1);
                e.vx = scale(dx, 260, l) as i16;
                e.vy = scale(dy, 260, l) as i16;
                e.st = st::STUN;
                e.t = 8;
            }
            s.ev(ev::HIT, x, y, dmg | (k as i32) << 16);
            return;
        }
        self.alive -= 1;
        self.kills += 1;
        self.combo = self.combo.saturating_add(1);
        if self.combo > self.best_combo {
            self.best_combo = self.combo;
        }
        self.combo_t = self.combo_time();
        let mut pts = POINTS[k as usize] * self.mult10() / 10;
        if cut {
            self.dash_kills = self.dash_kills.saturating_add(1);
            pts += 2 * self.dash_kills as u32; // deeper cuts score more
            if winding {
                pts *= 2;
                s.ev(ev::COUNTER, x, y, 0);
            }
        }
        self.score = self.score.saturating_add(pts);
        s.ev(ev::KILL, x, y, k as i32 | (pts.min(0xffff) as i32) << 8 | (cut as i32) << 24);

        let vamp = self.ups[up::VAMP];
        // Passive orbit and star kills should not pay for standing in danger.
        if vamp > 0 && cut && self.blood != u16::MAX {
            self.blood += 1;
            if self.blood >= [0, 36, 28, 20][(vamp & 3) as usize] {
                self.blood = 0;
                if self.hearts < self.max_hearts {
                    self.blood = u16::MAX; // One earned heal each wave.
                    self.hearts += 1;
                    s.ev(ev::HEAL, self.px, self.py, 1);
                }
            }
        }
        if k == kind::BOMBER {
            self.blast(x, y, 2700, 20, 6, true);
        }
        if k == kind::SHADOW {
            self.boss_up = 0;
            self.hearts = self.max_hearts;
            s.ev(ev::HEAL, self.px, self.py, 9);
        }
        if cut && self.ups[up::STORM] > 0 {
            self.storm(i, x, y, s);
        }
    }

    /// Lightning leaps from a dash kill to the next few enemies in reach.
    fn storm<S: Sink>(&mut self, from: usize, x: i32, y: i32, s: &mut S) {
        let mut n = self.ups[up::STORM];
        let hi = self.hi as usize;
        let mut j = from;
        for _ in 0..hi.min(24) {
            j += 1;
            if j >= hi {
                j = 0;
            }
            let o = &self.e[j];
            if o.hp > 0 && within(o.x - x, o.y - y, 5 * U) {
                s.ev(ev::ZAP, x, y, j as i32);
                self.strike(j, 9, false, s);
                n -= 1;
                if n == 0 {
                    break;
                }
            }
        }
    }

    fn hurt<S: Sink>(&mut self, by: u8, s: &mut S) {
        if self.iframes > 0 || self.hearts == 0 {
            return;
        }
        if self.guard > 0 {
            self.guard = 0;
            self.iframes = 38;
            s.ev(ev::HEAL, self.px, self.py, 2);
            return;
        }
        self.hearts -= 1;
        // longer to recover while a new player is still finding the keys
        self.iframes = if self.wave < 3 { 64 } else { 38 };
        self.shock = 1;
        self.killer = by;
        self.wave_hits = self.wave_hits.saturating_add(1);
        self.combo /= 2;
        s.ev(ev::HURT, self.px, self.py, by as i32);
    }

    fn blast(&mut self, x: i32, y: i32, r: i32, dmg: i32, t: u8, hurts: bool) {
        for b in self.x.iter_mut() {
            if b.t == 0 {
                *b = Blast { x, y, r: r as i16, dmg: dmg as i16, t, hurts: hurts as u8, pad: [0; 2] };
                return;
            }
        }
    }

    fn blasts<S: Sink>(&mut self, s: &mut S) {
        for q in 0..MAX_X {
            if self.x[q].t == 0 {
                continue;
            }
            self.x[q].t -= 1;
            if self.x[q].t > 0 {
                continue;
            }
            let b = self.x[q];
            s.ev(ev::BOOM, b.x, b.y, b.r as i32 | (b.hurts as i32) << 16);
            let r = b.r as i32;
            for i in 0..self.hi as usize {
                let e = &self.e[i];
                if e.hp > 0 && within(e.x - b.x, e.y - b.y, r) {
                    self.strike(i, b.dmg as i32, false, s);
                }
            }
            if b.hurts != 0 && within(self.px - b.x, self.py - b.y, r - 500) {
                self.hurt(kind::BOMBER, s);
            }
        }
    }

    // -------------------------------------------------------- projectiles

    fn nearest(&self, x: i32, y: i32, skip: u32, reach: u64) -> Option<usize> {
        let mut best = reach;
        let mut at = None;
        for i in 0..self.hi as usize {
            let e = &self.e[i];
            if e.hp > 0 && (i >= 32 || skip & (1 << i) == 0) {
                let l = len(e.x - x, e.y - y);
                if l < best {
                    best = l;
                    at = Some(i);
                }
            }
        }
        at
    }

    fn stars<S: Sink>(&mut self, s: &mut S) {
        if self.star_cd > 0 {
            self.star_cd -= 1;
        } else if self.alive > 0 {
            self.star_cd = [36, 28, 22, 17][(self.ups[up::HANDS] & 3) as usize];
            let (px, py) = (self.px, self.py);
            let mut skip = 0u32;
            for _ in 0..=self.ups[up::FAN] {
                let Some(i) = self.nearest(px, py, skip, 11 * U as u64) else { break };
                if i < 32 {
                    skip |= 1 << i;
                }
                let life = 1 + self.ups[up::PIERCE];
                if let Some(q) = self.s.iter_mut().find(|q| q.life == 0) {
                    *q = Star { x: px, y: py, target: i as u8, life, ttl: 40, pad: 0 };
                    s.ev(ev::THROW, px, py, i as i32);
                }
            }
        }
        for q in 0..MAX_S {
            let mut st = self.s[q];
            if st.life == 0 {
                continue;
            }
            st.ttl -= 1;
            if st.ttl == 0 {
                self.s[q].life = 0;
                continue;
            }
            let mut i = st.target as usize;
            if self.e[i].hp <= 0 {
                match self.nearest(st.x, st.y, 0, 7 * U as u64) {
                    Some(n) => i = n,
                    None => {
                        self.s[q].life = 0;
                        continue;
                    }
                }
                st.target = i as u8;
            }
            let (dx, dy) = (self.e[i].x - st.x, self.e[i].y - st.y);
            let l = len(dx, dy).max(1);
            if l < 760 {
                st.x += dx;
                st.y += dy;
                st.life -= 1;
                st.ttl = 24;
                self.s[q] = st;
                self.strike(i, 5 + 3 * self.ups[up::PIERCE] as i32, false, s);
                if st.life > 0 {
                    let skip = if i < 32 { 1 << i } else { 0 };
                    match self.nearest(st.x, st.y, skip, 6 * U as u64) {
                        Some(n) => self.s[q].target = n as u8,
                        None => self.s[q].life = 0,
                    }
                }
                continue;
            }
            st.x += scale(dx, 700, l);
            st.y += scale(dy, 700, l);
            self.s[q] = st;
        }
    }

    fn shoot<S: Sink>(&mut self, x: i32, y: i32, vx: i16, vy: i16, source: u8, s: &mut S) {
        for b in self.b.iter_mut() {
            if b.ttl == 0 {
                *b = Bullet { x, y, vx, vy, ttl: 75, source, pad: [0; 2] };
                s.ev(ev::SHOT, x, y, 0);
                return;
            }
        }
    }

    fn shots<S: Sink>(&mut self, s: &mut S) {
        let (px, py) = (self.px, self.py);
        let dashing = self.iframes > 0;
        let mut hit = None;
        for b in self.b.iter_mut() {
            if b.ttl == 0 {
                continue;
            }
            b.ttl -= 1;
            b.x += b.vx as i32;
            b.y += b.vy as i32;
            if !dashing && within(b.x - px, b.y - py, 560) {
                b.ttl = 0;
                hit.get_or_insert(b.source);
            }
        }
        if let Some(source) = hit {
            self.hurt(source, s);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    pub fn heading(dx: i32, dy: i32) -> u8 {
        let mut best = i64::MIN;
        let mut at = 0;
        for (i, d) in DIRS.iter().enumerate() {
            let dot = d.0 as i64 * dx as i64 + d.1 as i64 * dy as i64;
            if dot > best {
                best = dot;
                at = i;
            }
        }
        at as u8 + 1
    }

    /// A middling player: strafes, and dashes at whoever is closest.
    pub fn bot(g: &Game) -> u8 {
        let mut near = None;
        let mut best = i64::MAX;
        for e in g.e.iter().take(g.hi as usize) {
            if e.hp > 0 {
                let (dx, dy) = ((e.x - g.px) as i64, (e.y - g.py) as i64);
                if dx * dx + dy * dy < best {
                    best = dx * dx + dy * dy;
                    near = Some((e.x - g.px, e.y - g.py));
                }
            }
        }
        let Some((dx, dy)) = near else { return 0 };
        let r = 4 * U as i64;
        if best < r * r && g.charges > 0 && g.dash_t == 0 && g.tick % 6 == 0 {
            return heading(dx, dy) | DASH_BIT;
        }
        heading(-dx - g.px / 3, -dy - g.py / 3)
    }

    fn run(seed: u64, waves: u8) -> (Game, u32) {
        let mut g: Game = unsafe { core::mem::zeroed() };
        g.init(&[1; UPS]);
        let mut peak = 0;
        while g.wave < waves || g.phase == phase::FIGHT {
            match g.phase {
                phase::DRAFT => {
                    g.deal(mix(seed ^ (g.wave as u64) << 32));
                    assert!(g.pick(0, seed));
                }
                phase::FIGHT => {
                    let i = bot(&g);
                    g.step(i, &mut Quiet);
                    peak = peak.max(g.alive as u32);
                    let n = g.e.iter().filter(|e| e.hp > 0).count();
                    assert_eq!(n, g.alive as usize, "alive counter drifted");
                    assert!(within(g.px, g.py, ARENA));
                }
                _ => break,
            }
        }
        (g, peak)
    }

    #[test]
    fn same_inputs_same_bytes() {
        for seed in 1..40 {
            let (a, _) = run(seed, 12);
            let (b, _) = run(seed, 12);
            let raw = |g: &Game| unsafe {
                core::slice::from_raw_parts(g as *const Game as *const u8, GAME_SIZE).to_vec()
            };
            assert_eq!(raw(&a), raw(&b));
        }
    }

    /// Value survival and damage separately with the same movement and seeds.
    fn draft_for(g: &Game, defensive: bool) -> usize {
        (0..3)
            .max_by_key(|&i| {
                let c = g.cards[i];
                let id = (c & 127) as usize;
                let value = match id {
                    up::RICE if g.hearts < 2 => 24,
                    up::RICE if g.max_hearts - g.hearts < 2 => 2,
                    up::VAMP | up::GI | up::RICE | up::GUARD if defensive => 12,
                    up::EDGE | up::STORM | up::FURY if !defensive => 12,
                    up::ARC | up::WIND | up::EMBER | up::EDGE => 8,
                    up::ZEN | up::BOUNTY => 1,
                    _ => 5,
                };
                value * if c & 128 != 0 { 2 } else { 1 }
            })
            .unwrap()
    }

    /// React to visible warnings and bullet velocity with the same delayed,
    /// noisy controls as the regular baseline. No access to future spawns.
    fn dodge(g: &Game, fallback: u8) -> u8 {
        if g.dash_t != 0 || g.iframes > 8 {
            return fallback;
        }
        let evade = |x, y| heading(x, y) | if g.charges > 0 { DASH_BIT } else { 0 };
        for b in &g.b {
            if b.ttl == 0 {
                continue;
            }
            let (vx, vy) = (b.vx as i32, b.vy as i32);
            for n in [5, 9, 13] {
                if b.ttl >= n as u8 && within(b.x + vx * n - g.px, b.y + vy * n - g.py, U) {
                    return evade(-vy, vx);
                }
            }
        }
        for b in &g.x {
            if b.t > 0 && b.hurts != 0 && within(b.x - g.px, b.y - g.py, b.r as i32 + 256) {
                return evade(g.px - b.x, g.py - b.y);
            }
        }
        for e in &g.e[..g.hi as usize] {
            if e.hp <= 0 || e.st != st::WIND || e.t > 12 {
                continue;
            }
            let (x, y) = (g.px - e.x, g.py - e.y);
            match e.kind {
                kind::BRUTE | kind::BOMBER if within(x, y, 3600) => return evade(x, y),
                kind::RUNNER | kind::SHADOW | kind::ARCHER => {
                    let (ax, ay) = (e.ax as i32, e.ay as i32);
                    let width = if e.kind == kind::SHADOW { 1300 } else { 950 };
                    if x * ax + y * ay > 0 && (x * ay - y * ax).abs() < width * len(ax, ay) as i32 {
                        return evade(-ay, ax);
                    }
                }
                _ => {}
            }
        }
        fallback
    }

    #[test]
    fn upgraded_lunges_cover_only_the_expected_corridor() {
        for (ax, ay) in [(1000, 0), (0, -1000), (-707, 707), (707, 707)] {
            for (level, distance, hit) in [(0, 10, false), (2, 10, true), (3, 14, false)] {
                let mut g: Game = unsafe { core::mem::zeroed() };
                g.init(&[level; UPS]);
                g.wave = 5;
                assert!(g.put(kind::SHADOW, -distance * ax, -distance * ay));
                g.e[0].ax = ax as i16;
                g.e[0].ay = ay as i16;
                g.e[0].st = st::WIND;
                g.e[0].t = 4;
                for tick in 0..12 {
                    g.tick = tick;
                    g.enemies(&mut Quiet);
                }
                assert_eq!(g.hearts < 4, hit);
            }
        }
    }

    /// Baselines and two build-aware policies (reaction, aim error, dash rhythm).
    #[test]
    fn balance_report() {
        for (name, react, sloppy, rhythm) in [
            ("novice", 10usize, 4u32, 13u32),
            ("regular", 7, 2, 8),
            ("expert", 4, 1, 6),
            ("guard", 7, 2, 8),
            ("power", 7, 2, 8),
        ] {
            let adaptive = matches!(name, "guard" | "power");
            let mut ends = [0u32; 41];
            let mut by = [0u32; 6];
            let (mut ticks, mut scores, mut fights) = (0u64, vec![], [(0u32, 0u32); 41]);
            for seed in 1..=200u64 {
                let mut g: Game = unsafe { core::mem::zeroed() };
                g.init(&[1, 1, 0, 1, 1, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0]);
                let mut lag = [0u8; 16];
                while g.wave < 40 || g.phase == phase::FIGHT {
                    match g.phase {
                        phase::DRAFT => {
                            g.deal(mix(seed ^ (g.wave as u64) << 32));
                            let choice =
                                if adaptive { draft_for(&g, name == "guard") } else { (seed % 3) as usize };
                            assert!(g.pick(choice, seed));
                        }
                        phase::FIGHT => {
                            let t = g.tick as usize;
                            let n = mix(seed << 32 | (t as u64 / 5)) as u32;
                            let mut want = player(&g, rhythm);
                            if adaptive {
                                want = dodge(&g, want);
                            }
                            let h = ((want & 63) as u32 + 31 + 32 + n % (2 * sloppy + 1) - sloppy) % 32 + 1;
                            if want & 63 != 0 {
                                want = want & DASH_BIT | h as u8;
                            }
                            lag[t % 16] = want;
                            let i = lag[(t + 16 - react) % 16];
                            g.step(i, &mut Quiet);
                            if g.phase != phase::FIGHT {
                                let f = &mut fights[g.wave as usize];
                                *f = (f.0 + 1, f.1 + g.wave_tick as u32);
                            }
                        }
                        _ => break,
                    }
                }
                ends[g.wave as usize] += 1;
                if g.phase == phase::DEAD {
                    by[g.killer as usize] += 1;
                }
                ticks += g.tick as u64;
                scores.push(g.score);
            }
            scores.sort();
            let median = ends
                .iter()
                .scan(0, |a, n| {
                    *a += n;
                    Some(*a)
                })
                .position(|a| a >= 100)
                .unwrap();
            let secs: Vec<u32> = fights.iter().take(16).skip(1).map(|f| f.1 / f.0.max(1) / 30).collect();
            println!(
                "{name:8} median end wave {median:2}  mean run {}s  median score {}  best {}",
                ticks / 200 / 30,
                scores[100],
                scores[199]
            );
            println!("         ends {:?}  killed by {by:?}", &ends[1..26]);
            println!("         secs per wave {secs:?}");
        }
    }

    /// Baseline circles the crowd and cuts the nearest target.
    fn player(g: &Game, rhythm: u32) -> u8 {
        let (mut best, mut at, mut fx, mut fy) = (i64::MAX, (0i32, 0i32), 0i64, 0i64);
        for e in g.e.iter().take(g.hi as usize).filter(|e| e.hp > 0) {
            let (dx, dy) = ((e.x - g.px) as i64, (e.y - g.py) as i64);
            let d = dx * dx + dy * dy + 1;
            if d < best {
                (best, at) = (d, (dx as i32, dy as i32));
            }
            let near = 5 * U as i64;
            if d < near * near {
                let w = near * near / d;
                (fx, fy) = (fx - dx * w, fy - dy * w);
            }
        }
        if best == i64::MAX {
            return if within(g.px, g.py, 2 * U) { 0 } else { heading(-g.px, -g.py) };
        }
        let r = 4 * U as i64 + 300;
        if best < r * r && g.charges > 0 && g.dash_t == 0 && g.tick % rhythm == 0 {
            return heading(at.0, at.1) | DASH_BIT;
        }
        if fx == 0 && fy == 0 {
            return heading(at.0 - g.px / 6, at.1 - g.py / 6);
        }
        let l = (fx.abs() + fy.abs()).max(1);
        let (ax, ay) = ((fx * 4096 / l) as i32, (fy * 4096 / l) as i32);
        heading(ax - ay / 2 - g.px / 7, ay + ax / 2 - g.py / 7)
    }

    #[test]
    fn bank_keeps_and_death_halves() {
        let mut g: Game = unsafe { core::mem::zeroed() };
        g.init(&[0; UPS]);
        assert!(!g.bank(), "nothing to bank before the first wave");
        g.deal(1);
        g.pick(0, 1);
        g.score = 1000;
        g.hearts = 0;
        g.step(0, &mut Quiet);
        assert_eq!((g.phase, g.score), (phase::DEAD, 500));
        g.step(0, &mut Quiet);
        assert_eq!(g.score, 500, "a finished run cannot move");
    }

    #[test]
    fn shadow_chains_before_resting_and_owns_its_volley() {
        for (wave, count) in [(5, 1), (10, 2), (25, 5)] {
            let mut g: Game = unsafe { core::mem::zeroed() };
            g.init(&[3; UPS]);
            g.wave = wave;
            assert!(g.put(kind::SHADOW, 6 * U, 0));
            g.e[0].st = st::CHASE;
            let mut lunges = 0;
            for _ in 0..80 {
                let prev = g.e[0].st;
                g.think(0, 0, 0, &mut Quiet);
                if prev == st::WIND && g.e[0].st == st::ACT {
                    lunges += 1;
                }
                if g.e[0].st == st::REST {
                    break;
                }
            }
            assert_eq!(lunges, count);
            assert_eq!(g.b[0].source, kind::SHADOW);
            g.b[0].x = 0;
            g.shots(&mut Quiet);
            assert_eq!(g.killer, kind::SHADOW);
        }
    }

    #[test]
    fn full_build_still_has_three_distinct_techniques() {
        let mut g: Game = unsafe { core::mem::zeroed() };
        g.init(&[0; UPS]);
        g.ups = [3; UPS];
        g.deal(7);
        assert_eq!(&g.cards[..3], &[16, 17, 18]);
        assert!(g.pick(0, 0));
        g.iframes = 0;
        g.hurt(kind::BRUTE, &mut Quiet);
        assert_eq!((g.hearts, g.guard), (4, 0));
    }

    #[test]
    fn red_thirst_rewards_cuts_once_per_wave() {
        let mut g: Game = unsafe { core::mem::zeroed() };
        g.init(&[0; UPS]);
        g.hearts = 1;
        g.ups[up::VAMP] = 3;
        for (cut, count, expected) in [(false, 20, 1), (true, 19, 1), (true, 1, 2), (true, 25, 2)] {
            for _ in 0..count {
                assert!(g.put(kind::GRUNT, 0, 0));
                g.strike(0, 100, cut, &mut Quiet);
            }
            assert_eq!(g.hearts, expected);
        }
        g.start_wave();
        assert_eq!(g.blood, 0);
    }

    #[test]
    fn cards_are_distinct_and_playable() {
        for seed in 0..2000u64 {
            let mut g: Game = unsafe { core::mem::zeroed() };
            g.init(&[0; UPS]);
            g.ups[(seed % 16) as usize] = 3;
            g.deal(mix(seed));
            let c = g.cards;
            assert!(c[0] & 127 != c[1] & 127 && c[1] & 127 != c[2] & 127 && c[0] & 127 != c[2] & 127);
            assert!(c[..3]
                .iter()
                .all(|c| c & 127 >= UPS as u8 || g.ups[(c & 127) as usize] < 3 || c & 127 == up::RICE as u8));
        }
    }
}
