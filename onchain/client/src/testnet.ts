/** Public deployment coordinates only. Never select a signing endpoint from a URL parameter. */
export const TESTNET = {
  name: "testnet",
  rpc: "https://rpc.testnet.x1.xyz",
  genesis: "C7ucgdDEhxLTpXHhWSZxavSVmaNTUJWwT5iTdeaviDho",
  program: "GMnCM3nyYU5nNP6oPd5hZNAMi8ghp4RUhTbnVbbm6kfm",
  faucet: false,
} as const;
