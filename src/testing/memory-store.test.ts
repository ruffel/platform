import { MemoryStore } from "./memory-store.js";
import { describeStoreContract } from "./store.contract.js";

describeStoreContract("the store in memory", () => new MemoryStore());
