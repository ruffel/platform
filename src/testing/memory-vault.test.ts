import { MemoryVault } from "./memory-vault.js";
import { describeVaultContract } from "./vault.contract.js";

describeVaultContract("the vault in memory", (limits) => new MemoryVault(limits));
