export class DatabaseService {
  constructor(adapter) { this.adapter = adapter; }
  list(collection, options) { return this.adapter.list(collection, options); }
  get(collection, id) { return this.adapter.get(collection, id); }
  create(collection, record) { return this.adapter.create(collection, record); }
  update(collection, id, changes) { return this.adapter.update(collection, id, changes); }
  remove(collection, id) { return this.adapter.remove(collection, id); }
}
