import fs from 'fs';
import path from 'path';
import type { Response } from 'express';
import { createInitialState, INITIAL_DOCTOR_SLOTS, type DoctorSlot } from './seedData.ts';
import type { CareDeskState } from '../src/types/caredesk.ts';

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data');

interface PersistedData {
  state: CareDeskState;
  slots: DoctorSlot[];
}

export class StaleStoreSnapshotError extends Error {
  constructor() {
    super('Store changed while processing this turn. Please retry.');
    this.name = 'StaleStoreSnapshotError';
  }
}

export class CareDeskStore {
  private data: PersistedData;
  private sseClients = new Set<Response>();
  private readonly storePath: string;
  private version = 0;

  constructor(dataDir = DEFAULT_DATA_DIR) {
    this.storePath = path.join(dataDir, 'caredesk-store.json');
    this.data = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedData {
    try {
      if (fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, 'utf-8');
        const parsed = JSON.parse(raw) as PersistedData;
        if (parsed?.state?.calls && parsed?.state?.patients) {
          for (const call of parsed.state.calls) {
            call.aiSpeaking = false;
            if (call.agentStateLabel === 'AI Speaking') {
              call.agentStateLabel = 'Listening';
            }
          }
          return parsed;
        }
      }
    } catch (err) {
      console.warn('Could not load store from disk, initializing fresh seed:', err);
    }
    const fresh: PersistedData = {
      state: createInitialState(),
      slots: structuredClone(INITIAL_DOCTOR_SLOTS),
    };
    this.saveToDisk(fresh);
    return fresh;
  }

  private saveToDisk(payload: PersistedData = this.data): void {
    try {
      const dataDir = path.dirname(this.storePath);
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
      fs.writeFileSync(this.storePath, JSON.stringify(payload, null, 2), 'utf-8');
    } catch (err) {
      console.error('Failed to persist store to disk:', err);
      throw err;
    }
  }

  getState(): CareDeskState {
    return this.data.state;
  }

  getSlots(): DoctorSlot[] {
    return this.data.slots;
  }

  getVersion(): number {
    return this.version;
  }

  commit(eventType = 'state_updated', payload?: unknown): CareDeskState {
    this.version += 1;
    this.saveToDisk();
    this.broadcast(eventType, payload ?? this.data.state);
    return this.data.state;
  }

  commitSnapshot(
    state: CareDeskState,
    slots: DoctorSlot[],
    eventType = 'state_updated',
    payload: unknown = state,
    expectedVersion?: number
  ): CareDeskState {
    if (expectedVersion !== undefined && expectedVersion !== this.version) {
      throw new StaleStoreSnapshotError();
    }

    const nextData = { state, slots };
    this.saveToDisk(nextData);
    this.data = nextData;
    this.version += 1;
    this.broadcast(eventType, payload);
    return this.data.state;
  }

  resetDemo(): CareDeskState {
    const nextData = {
      state: createInitialState(),
      slots: structuredClone(INITIAL_DOCTOR_SLOTS),
    };
    this.saveToDisk(nextData);
    this.data = nextData;
    this.version += 1;
    this.broadcast('state_updated', this.data.state);
    return this.data.state;
  }

  addSseClient(res: Response): void {
    this.sseClients.add(res);
  }

  removeSseClient(res: Response): void {
    this.sseClients.delete(res);
  }

  broadcast(event: string, data: unknown): void {
    const serialized = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(serialized);
      } catch {
        this.sseClients.delete(client);
      }
    }
  }
}

export const store = new CareDeskStore();
