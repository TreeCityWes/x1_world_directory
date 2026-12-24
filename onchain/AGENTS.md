# One More Block

Work from `onchain/`. The browser game has its own Vite package. Its simulation, WebAssembly adapter and Pinocchio program share one Cargo workspace. The repository's Next.js checks do not cover this game.

- Use Node 24, `npm ci`, `npm run typecheck`, `npm test`, `npm run build` and `npm run test:browser`. Browser checks use installed Chrome and touch emulation.
- Run `bash scripts/build.sh all` on Linux or `wsl bash scripts/build.sh all` from Windows. The tested tools are Rust 1.95.0 with the wasm32-unknown-unknown target, Agave 2.3.0 and SBF platform tools v1.54. Keep `client/public/omb.wasm` synchronized with Rust. Rebuild `cast.glb` with Blender after changing `client/art/build.py`.
- Preserve integer simulation and deterministic input order. The 3,000-byte Game starts at offset 128 in a Run. A board holds ten 80-byte rows after its 32-byte header. Review `core/src/lib.rs`, `wasm/src/lib.rs`, `program/src/lib.rs`, `client/src/sim.ts`, `chain.ts` and `history.ts` together when changing fields, instructions or event logs. Existing history depends on the rules that created it.
- Use disposable loopback ledgers. Start `bash scripts/localnet.sh` for `npm run test:local`. Use `PORT=8999 TICKS=8 bash scripts/localnet.sh` for `npm run test:fast`. These commands expect unused ports. Stop only validators you started. Rebuild and start fresh validators after changing the program.
- The local program address is generated in `.local-program`. The signing key stays outside the checkout. Never include keypairs, private wallet material or ledgers in Git. Keep test scripts pointed at loopback.
- For UI changes inspect the opening, boss charge and bank choice. Rotate a draft through 320×568, 667×375 and 844×390. Test keyboard focus, pointer cancellation, expiration and pause. Record real-device or human results separately from bot and browser measurements.
- The package overrides the web3.js JSON-RPC client to Jayson 5.1.0 to remove vulnerable transitive versions. Exercise both Node validator scripts and Chrome's browser client before changing that pin.
