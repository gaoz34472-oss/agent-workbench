import {readJSON, writeJSON} from './storage.mjs';

const accountFailure = failure => ['auth', 'billing'].includes(failure?.code);
const modelFailure = failure => ['permission', 'model'].includes(failure.code);

export class ConnectionHealth {
  constructor(file) {
    this.file = file;
    this.records = file ? readJSON(file, {}) : {};
  }

  get(provider) {
    return Object.hasOwn(this.records, provider)
      ? structuredClone(this.records[provider])
      : {state: 'unverified', models: {}};
  }

  save(provider, health) {
    const records = {...this.records, [provider]: health};
    if (this.file) writeJSON(this.file, records);
    this.records = records;
  }

  clear(provider) {
    this.save(provider, {state: 'unverified', models: {}});
  }

  catalog(provider, at) {
    const health = this.get(provider);
    if (health.state === 'unverified') health.state = 'catalog_ready';
    this.save(provider, {...health, catalogCheckedAt: at});
  }

  result(provider, model, result, failure) {
    if (failure?.code === 'cancelled') return;
    const health = this.get(provider);
    const previous = Object.hasOwn(health.models, model) ? health.models[model] : {};
    const at = new Date().toISOString();
    let checked;
    if (failure) {
      checked = {...previous, state: accountFailure(failure) ? 'blocked' : 'error', lastCheckedAt: at, lastError: failure};
      if (accountFailure(failure)) {
        health.state = 'blocked';
        health.lastError = failure;
      } else if (!accountFailure(health.lastError)) {
        if (modelFailure(failure)) {
          health.state = Object.entries(health.models).some(([id, entry]) => id !== model && entry.state === 'ready') ? 'ready' : 'error';
          delete health.lastError;
        } else {
          health.state = 'error';
          health.lastError = failure;
        }
      }
    } else {
      checked = {state: 'ready', lastCheckedAt: at, lastSuccessAt: at, modelInfo: result.modelInfo, usage: result.usage};
      health.state = 'ready';
      health.lastSuccessAt = at;
      health.lastModel = model;
      delete health.lastError;
    }
    health.models = {...health.models, [model]: checked};
    this.save(provider, health);
  }
}
