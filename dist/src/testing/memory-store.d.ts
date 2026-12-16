/**
 * A store in memory: the reference the {@link Store} interface is defined
 * against, and what an app's tests run on in place of IndexedDB. The
 * IndexedDB store is held to the same contract (`store.contract.ts`).
 */
import { type Entry, type Row, type Stand, type Store } from "../contracts/index.js";
export declare class MemoryStore implements Store {
    #private;
    list(type: string): Promise<Entry[]>;
    put(kept: Entry): Promise<void>;
    remove(type: string, id: string): Promise<void>;
    stand(): Promise<Stand | null>;
    turnOn(key: string): Promise<void>;
    restart(key: string): Promise<boolean>;
    turnOff(key: string): Promise<boolean>;
    owed(): Promise<Row[]>;
    step(key: string, place: number, entries: readonly Entry[], change: (held: readonly (Row | undefined)[]) => readonly Row[]): Promise<boolean>;
}
