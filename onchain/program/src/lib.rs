//! ONE MORE BLOCK on X1.
//!
//! The program never accepts a score. It accepts *inputs*, replays them through
//! `omb_core` (the same code the browser runs) and keeps whatever score comes out.
//!
//! A run: `Start` -> (`Pick` -> `Advance`...)* -> `Finish`.
//! `Start` is signed by the player's wallet and names a throwaway session key;
//! the session key signs everything after that, so there is one wallet popup.
use core::mem::size_of;
use omb_core::{phase, seed_from, Game, Quiet, GAME_SIZE, UPS};
use pinocchio::{
    account_info::AccountInfo,
    entrypoint,
    instruction::{Seed, Signer},
    log::sol_log_data,
    program_error::ProgramError,
    pubkey::{find_program_address, Pubkey},
    sysvars::{clock::Clock, rent::Rent, Sysvar},
    ProgramResult,
};
use pinocchio_system::instructions::{Allocate, Assign, CreateAccount, Transfer, WithdrawNonceAccount};

entrypoint!(process);

// X1 testnet has the dedicated clock and rent syscalls but not sol_get_sysvar.
// Preserve Pinocchio's ABI and use its typed syscall bindings.
#[repr(transparent)]
struct ClusterClock(Clock);
impl Sysvar for ClusterClock {
    pinocchio::impl_sysvar_get!(sol_get_clock_sysvar);
}

#[repr(transparent)]
struct ClusterRent(Rent);
impl Sysvar for ClusterRent {
    pinocchio::impl_sysvar_get!(sol_get_rent_sysvar);
}

fn current_slot() -> Result<u64, ProgramError> {
    Ok(ClusterClock::get()?.0.slot)
}

pub const RUN_MAGIC: u64 = u64::from_le_bytes(*b"OMBRUN01");
pub const BOARD_MAGIC: u64 = u64::from_le_bytes(*b"OMBBRD01");
pub const TOP: usize = 10;
/// The grace period accommodates hit stops and ordinary network delays.
/// Slot deadlines bound the submission window but cannot identify bots.
pub const SLACK: u64 = 80;

/// SysvarS1otHashes111111111111111111111111111
const SLOT_HASHES: Pubkey = [
    6, 167, 213, 23, 25, 47, 10, 175, 198, 242, 101, 227, 251, 119, 204, 122, 218, 130, 197, 41, 208, 190, 59, 19,
    110, 45, 0, 85, 32, 0, 0, 0,
];

#[repr(C)]
pub struct Run {
    pub magic: u64,
    pub player: Pubkey,
    pub session: Pubkey,
    /// Cards are dealt from the hash of the first slot at or after this one.
    pub target_slot: u64,
    pub wave_slot: u64,
    pub champion: Pubkey,
    pub funded: u64,
    pub game: Game,
}

#[repr(C)]
#[derive(Clone, Copy)]
pub struct Entry {
    pub player: Pubkey,
    pub score: u32,
    pub kills: u32,
    /// Players this champion's shadow has killed.
    pub shadow_kills: u32,
    pub best_combo: u16,
    pub wave: u8,
    pub hearts: u8,
    pub build: [u8; UPS],
    pub slot: u64,
    pub pad: u64,
}

#[repr(C)]
pub struct Board {
    pub magic: u64,
    pub runs: u64,
    pub kills: u64,
    /// Game ticks X1 has re-executed, for everyone, ever.
    pub ticks: u64,
    pub top: [Entry; TOP],
}

const _: () = assert!(size_of::<Entry>() == 80);
const _: () = assert!(size_of::<Run>() == 128 + GAME_SIZE);

#[repr(u32)]
enum E {
    BadAccount = 1,
    NotReady = 2,
    WrongTick = 4,
    WrongPhase = 5,
    HandChanged = 6,
}
impl From<E> for ProgramError {
    fn from(e: E) -> Self {
        ProgramError::Custom(e as u32)
    }
}

/// View an account we own as `T`, checking owner, size and tag.
#[allow(clippy::mut_from_ref)]
fn load<'a, T>(a: &'a AccountInfo, program: &Pubkey, magic: u64) -> Result<&'a mut T, ProgramError> {
    if !a.is_owned_by(program) || a.data_len() != size_of::<T>() || !a.is_writable() {
        return Err(E::BadAccount.into());
    }
    // SAFETY: account data is 8-aligned and `size_of::<T>()` long, `T` is plain
    // old data, and every instruction loads each distinct account once.
    let t = unsafe { &mut *(a.borrow_mut_data_unchecked().as_mut_ptr() as *mut T) };
    if unsafe { *(t as *const T as *const u64) } != magic {
        return Err(E::BadAccount.into());
    }
    Ok(t)
}

fn process(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let (op, rest) = data.split_first().ok_or(ProgramError::InvalidInstructionData)?;
    if matches!(*op, 0 | 1 | 4 | 5) && !rest.is_empty() {
        return Err(ProgramError::InvalidInstructionData);
    }
    match op {
        0 => init_board(program, accounts),
        1 => start(program, accounts),
        2 => pick(program, accounts, rest),
        3 => advance(program, accounts, rest),
        4 => finish(program, accounts),
        5 => abandon(program, accounts),
        _ => Err(ProgramError::InvalidInstructionData),
    }
}

/// Create a program address even if a stranger has already sent it lamports,
/// which would make a plain `CreateAccount` fail for ever.
fn create(payer: &AccountInfo, to: &AccountInfo, space: usize, owner: &Pubkey, seeds: &[Seed]) -> ProgramResult {
    let rent = ClusterRent::get()?.0.minimum_balance(space);
    let sign = [Signer::from(seeds)];
    let have = to.lamports();
    if have == 0 {
        return CreateAccount { from: payer, to, lamports: rent, space: space as u64, owner }.invoke_signed(&sign);
    }
    if have < rent {
        Transfer { from: payer, to, lamports: rent - have }.invoke()?;
    }
    Allocate { account: to, space: space as u64 }.invoke_signed(&sign)?;
    Assign { account: to, owner }.invoke_signed(&sign)
}

/// [payer s w, board w, system]
fn init_board(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [payer, board, _system, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let (key, bump) = find_program_address(&[b"board"], program);
    if board.key() != &key {
        return Err(E::BadAccount.into());
    }
    let bump = [bump];
    create(payer, board, size_of::<Board>(), program, &[Seed::from(b"board"), Seed::from(&bump)])?;
    let b = unsafe { &mut *(board.borrow_mut_data_unchecked().as_mut_ptr() as *mut Board) };
    b.magic = BOARD_MAGIC;
    Ok(())
}

/// [player s w, run w, board, session, system]
fn start(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [player, run, board, session, _system, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if !player.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let (key, bump) = find_program_address(&[b"run", player.key()], program);
    if run.key() != &key || !board.is_owned_by(program) || board.data_len() != size_of::<Board>() {
        return Err(E::BadAccount.into());
    }
    let bump = [bump];
    create(
        player,
        run,
        size_of::<Run>(),
        program,
        &[Seed::from(b"run"), Seed::from(player.key()), Seed::from(&bump)],
    )?;
    let b = unsafe { &*(board.borrow_data_unchecked().as_ptr() as *const Board) };
    if b.magic != BOARD_MAGIC {
        return Err(E::BadAccount.into());
    }
    let r = unsafe { &mut *(run.borrow_mut_data_unchecked().as_mut_ptr() as *mut Run) };
    // A funded session is a system nonce account. Its key can pay fees,
    // but only the run PDA can withdraw its balance, back to this player.
    // External fee payers with no data are also supported (validator tests).
    r.funded = 0;
    if session.data_len() != 0 {
        if !session.is_owned_by(&pinocchio_system::ID) || session.data_len() != 80 {
            return Err(E::BadAccount.into());
        }
        let d = session.try_borrow_data()?;
        if d[..8] != [1, 0, 0, 0, 1, 0, 0, 0] || d[8..40] != key {
            return Err(E::BadAccount.into());
        }
        r.funded = 1;
    }
    r.magic = RUN_MAGIC;
    r.player = *player.key();
    r.session = *session.key();
    r.champion = b.top[0].player;
    r.game.init(&b.top[0].build);
    r.target_slot = current_slot()? + 2;
    sol_log_data(&[&b.top[0].build, &b.top[0].player]);
    Ok(())
}

/// Load a run on behalf of its session key.
fn session_run<'a>(
    program: &Pubkey,
    session: &AccountInfo,
    run: &'a AccountInfo,
) -> Result<&'a mut Run, ProgramError> {
    let r: &mut Run = load(run, program, RUN_MAGIC)?;
    if !session.is_signer() || session.key() != &r.session {
        return Err(ProgramError::MissingRequiredSignature);
    }
    Ok(r)
}

/// SlotHashes is `u64 count` then `(u64 slot, [u8; 32] hash)`, newest first.
struct Hashes<'a>(&'a [u8]);
impl Hashes<'_> {
    fn count(&self) -> usize {
        u64::from_le_bytes(self.0[..8].try_into().unwrap()) as usize
    }
    fn slot(&self, i: usize) -> u64 {
        u64::from_le_bytes(self.0[8 + i * 40..16 + i * 40].try_into().unwrap())
    }
    fn hash(&self, i: usize) -> &[u8; 32] {
        self.0[16 + i * 40..48 + i * 40].try_into().unwrap()
    }
    /// The first slot at or after `target`; `None` once it has left the sysvar.
    fn at(&self, target: u64) -> Result<Option<usize>, E> {
        let n = self.count().min((self.0.len() - 8) / 40);
        if n == 0 || self.slot(0) < target {
            return Err(E::NotReady);
        }
        if self.slot(n - 1) > target {
            return Ok(None);
        }
        let mut i = ((self.slot(0) - target) as usize).min(n - 1);
        while self.slot(i) < target {
            i -= 1; // skipped slots shift entries toward the front
        }
        Ok(Some(i))
    }
}

/// [session s, run w, slot_hashes] choice, target slot LE, three displayed card bytes.
fn pick(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [session, run, hashes, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let r: &mut Run = load(run, program, RUN_MAGIC)?;
    let choice = *data.first().ok_or(ProgramError::InvalidInstructionData)?;
    if !session.is_signer() || (session.key() != &r.session && !(choice == 3 && session.key() == &r.player)) {
        return Err(ProgramError::MissingRequiredSignature);
    }
    if r.game.phase != phase::DRAFT || choice > 3 || (choice == 3 && r.game.wave == 0) {
        return Err(E::WrongPhase.into());
    }
    if data.len() != 12 || data[1..9] != r.target_slot.to_le_bytes() {
        return Err(E::HandChanged.into());
    }
    if choice == 3 {
        return if r.game.bank() { Ok(()) } else { Err(E::WrongPhase.into()) };
    }
    if hashes.key() != &SLOT_HASHES {
        return Err(E::BadAccount.into());
    }
    let raw = unsafe { hashes.borrow_data_unchecked() };
    let h = Hashes(raw);
    let wave = r.game.wave as u64;
    // Dither past ~3 minutes and the hash is gone. The stand-in hand is fixed per
    // run and wave, so waiting buys one known alternative and never a reroll.
    let seed = match h.at(r.target_slot)? {
        Some(i) => seed_from(h.hash(i), run.key(), wave),
        None => seed_from(run.key(), run.key(), wave),
    };
    let fresh = seed_from(h.hash(0), run.key(), wave);
    r.game.deal(seed);
    if r.game.cards[..3] != data[9..] {
        return Err(E::HandChanged.into());
    }
    if !r.game.pick(choice as usize, fresh) {
        return Err(E::WrongPhase.into());
    }
    // With both seeds in the log, anyone can rebuild and watch this run from
    // transaction history alone, long after the run account is closed.
    sol_log_data(&[&seed.to_le_bytes(), &fresh.to_le_bytes()]);
    r.wave_slot = current_slot()?;
    Ok(())
}

/// [session s, run w]  data: u32 first tick, then (count, input) pairs.
fn advance(program: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [session, run, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let r = session_run(program, session, run)?;
    if data.len() < 6 || data.len() % 2 != 0 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let first = u32::from_le_bytes([data[0], data[1], data[2], data[3]]);
    let g = &mut r.game;
    if g.phase != phase::FIGHT {
        return Err(E::WrongPhase.into());
    }
    if g.tick != first {
        return Err(E::WrongTick.into()); // a resend, or a chunk that overtook another
    }
    let slot = current_slot()?;
    if slot.saturating_sub(r.wave_slot) > g.wave_tick as u64 / 11 + SLACK {
        g.phase = phase::DEAD; // the block moved on without you
        g.score /= 2;
        g.killer = omb_core::kind::TIMEOUT;
        return Ok(());
    }
    for pair in data[4..].chunks_exact(2) {
        if pair[0] == 0 {
            return Err(ProgramError::InvalidInstructionData);
        }
        for _ in 0..pair[0] {
            if g.phase != phase::FIGHT {
                return Err(E::WrongPhase.into());
            }
            g.step(pair[1], &mut Quiet);
        }
    }
    if g.phase == phase::DRAFT {
        r.target_slot = slot + 2;
    }
    Ok(())
}

/// [session or player s, run w, player w, board w]
fn finish(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [signer, run, player, board, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let r: &mut Run = load(run, program, RUN_MAGIC)?;
    let b: &mut Board = load(board, program, BOARD_MAGIC)?;
    if !signer.is_signer()
        || (signer.key() != &r.session && signer.key() != &r.player)
        || player.key() != &r.player
    {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let g = &r.game;
    if g.phase != phase::DEAD && g.phase != phase::BANKED {
        return Err(E::WrongPhase.into());
    }
    b.runs += 1;
    b.kills += g.kills as u64;
    b.ticks += g.tick as u64;
    if g.phase == phase::DEAD && g.hearts == 0 && g.killer == omb_core::kind::SHADOW {
        if let Some(e) = b.top.iter_mut().find(|e| e.score > 0 && e.player == r.champion) {
            e.shadow_kills += 1;
        }
    }
    // one row per wallet, best score wins
    let old = b.top.iter().position(|e| e.score > 0 && e.player == r.player);
    if g.score > 0 && old.map_or(true, |i| g.score > b.top[i].score) {
        let at = b.top.iter().position(|e| g.score > e.score).unwrap_or(TOP);
        if at < TOP {
            let shadow_kills = old.map_or(0, |i| b.top[i].shadow_kills);
            let last = old.unwrap_or(TOP - 1);
            for i in (at..last).rev() {
                b.top[i + 1] = b.top[i];
            }
            b.top[at] = Entry {
                player: r.player,
                score: g.score,
                kills: g.kills,
                shadow_kills,
                best_combo: g.best_combo,
                wave: g.wave,
                hearts: g.hearts,
                build: g.ups,
                slot: current_slot()?,
                pad: 0,
            };
        }
    }
    let funded = r.funded;
    let session = r.session;
    refund(program, run, player, funded, session, &accounts[4..])?;
    close(run, player)
}

/// [player s w, run w]  Throw away an unfinished run and recover its rent.
fn abandon(program: &Pubkey, accounts: &[AccountInfo]) -> ProgramResult {
    let [player, run, ..] = accounts else { return Err(ProgramError::NotEnoughAccountKeys) };
    let r: &mut Run = load(run, program, RUN_MAGIC)?;
    if !player.is_signer() || player.key() != &r.player {
        return Err(ProgramError::MissingRequiredSignature);
    }
    // A move can land while the player is approving recovery. Preserve a
    // completed wave for wallet banking even if a discard was already signed.
    if r.game.phase != phase::FIGHT && !(r.game.phase == phase::DRAFT && r.game.wave == 0) {
        return Err(E::WrongPhase.into());
    }
    refund(program, run, player, r.funded, r.session, &accounts[2..])?;
    close(run, player)
}

// Close the fee account atomically with the run. The player can call this
// through finish/abandon even if the browser and session key have disappeared.
fn refund(
    program: &Pubkey,
    run: &AccountInfo,
    player: &AccountInfo,
    funded: u64,
    session: Pubkey,
    extra: &[AccountInfo],
) -> ProgramResult {
    if funded == 0 {
        return Ok(());
    }
    let [account, recent, rent, _system, ..] = extra else { return Err(ProgramError::NotEnoughAccountKeys) };
    if account.key() != &session {
        return Err(E::BadAccount.into());
    }
    let (key, bump) = find_program_address(&[b"run", player.key()], program);
    if run.key() != &key {
        return Err(E::BadAccount.into());
    }
    let bump = [bump];
    let seeds = [Seed::from(b"run"), Seed::from(player.key()), Seed::from(&bump)];
    WithdrawNonceAccount {
        account,
        recipient: player,
        authority: run,
        recent_blockhashes_sysvar: recent,
        rent_sysvar: rent,
        lamports: account.lamports(),
    }
    .invoke_signed(&[Signer::from(&seeds)])
}

fn close(from: &AccountInfo, to: &AccountInfo) -> ProgramResult {
    if !to.is_writable() || from.key() == to.key() {
        return Err(E::BadAccount.into());
    }
    let n = from.lamports();
    unsafe {
        *to.borrow_mut_lamports_unchecked() += n;
        *from.borrow_mut_lamports_unchecked() = 0;
        // poison the tag so a same-transaction refund cannot revive the run
        *(from.borrow_mut_data_unchecked().as_mut_ptr() as *mut u64) = 0;
    }
    from.close()
}
