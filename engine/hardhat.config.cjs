require("@nomicfoundation/hardhat-chai-matchers");
require("@nomicfoundation/hardhat-ethers");
const fs = require("node:fs");
const os = require("node:os");
// interval mining so block time keeps moving on the local demo chain (windows need real time to pass)
const networks = { hardhat: { mining: { auto: true, interval: 5000 } }, localhost: { url: "http://127.0.0.1:8546" } };
// Robinhood Chain mainnet. The deployer key lives outside the repo.
const mainKey = process.env.NERITH_MAINNET_KEY || os.homedir() + "/.kedge-mainnet/deployer.key";
if (fs.existsSync(mainKey)) networks.rhmain = { url: "https://rpc.mainnet.chain.robinhood.com", chainId: 4663, accounts: [fs.readFileSync(mainKey, "utf8").trim()] };
module.exports = { solidity: { version: "0.8.24", settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true } }, networks };
