//! Browser side of the shared core. JS reads `Game` and the event log straight
//! out of linear memory, so there is no glue code to generate or trust.
use omb_core::{Game, Sink, GAME_SIZE, UPS};

const MAX_EV: usize = 256;

#[repr(C, align(8))]
struct Mem {
    game: Game,
    ev: [[i32; 4]; MAX_EV],
    scratch: [u8; 64],
}
static mut MEM: Mem = unsafe { core::mem::zeroed() };
static mut EV_N: usize = 0;

struct Log;
impl Sink for Log {
    fn ev(&mut self, k: u8, x: i32, y: i32, a: i32) {
        // SAFETY: wasm is single threaded.
        unsafe {
            if EV_N < MAX_EV {
                MEM.ev[EV_N] = [k as i32, x, y, a];
                EV_N += 1;
            }
        }
    }
}

#[allow(static_mut_refs)]
fn g() -> &'static mut Game {
    unsafe { &mut MEM.game }
}

#[no_mangle]
pub extern "C" fn game_ptr() -> *const Game {
    g()
}
#[no_mangle]
pub extern "C" fn game_size() -> usize {
    GAME_SIZE
}
#[no_mangle]
pub extern "C" fn ev_ptr() -> *const i32 {
    unsafe { core::ptr::addr_of!(MEM.ev) as *const i32 }
}
/// 64 spare bytes for passing the champion's build in.
#[no_mangle]
pub extern "C" fn scratch_ptr() -> *const u8 {
    unsafe { core::ptr::addr_of!(MEM.scratch) as *const u8 }
}
#[no_mangle]
pub extern "C" fn init() {
    let mut b = [0u8; UPS];
    unsafe { core::ptr::copy_nonoverlapping(scratch_ptr(), b.as_mut_ptr(), UPS) };
    g().init(&b);
}
#[no_mangle]
pub extern "C" fn deal(lo: u32, hi: u32) {
    g().deal((hi as u64) << 32 | lo as u64);
}
#[no_mangle]
pub extern "C" fn pick(i: u32, lo: u32, hi: u32) -> u32 {
    g().pick(i as usize, (hi as u64) << 32 | lo as u64) as u32
}
/// Deal from the block hash and run address held in scratch, exactly as X1 does.
#[no_mangle]
pub extern "C" fn deal_from_hash() {
    let (mut h, mut r) = ([0u8; 32], [0u8; 32]);
    unsafe {
        core::ptr::copy_nonoverlapping(scratch_ptr(), h.as_mut_ptr(), 32);
        core::ptr::copy_nonoverlapping(scratch_ptr().add(32), r.as_mut_ptr(), 32);
    }
    let g = g();
    g.deal(omb_core::seed_from(&h, &r, g.wave as u64));
}
#[no_mangle]
pub extern "C" fn bank() -> u32 {
    g().bank() as u32
}
/// Advance one tick; returns how many events were logged.
#[no_mangle]
pub extern "C" fn step(input: u32) -> usize {
    unsafe { EV_N = 0 };
    g().step(input as u8, &mut Log);
    unsafe { EV_N }
}
