/**
 * A vault in memory: the reference the {@link Vault} interface is defined
 * against, and what an app's tests run on in place of a server. The server's
 * rules are held to the same contract (`vault.contract.ts`).
 */
import { type Added, type Asked, type Limits, type Made, type Removed, type Vault } from "../contracts/index.js";
export declare class MemoryVault implements Vault {
    #private;
    constructor(limits?: Partial<Limits>, now?: () => number);
    make(stream: string, write: string, read: string): Promise<Made>;
    after(stream: string, read: string, seq: number): Promise<Asked>;
    add(stream: string, write: string, after: number, body: string): Promise<Added>;
    remove(stream: string, write: string): Promise<Removed>;
}
/**
 * No server at all: every answer is the server out of reach. What an app is
 * given where it is given none, so sync can be turned on nowhere and
 * nothing else needs to know there is no server.
 */
export declare const outOfReach: Vault;
