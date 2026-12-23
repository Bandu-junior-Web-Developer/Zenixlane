export class DatabaseService {
  constructor(adapter) { this.adapter = adapter; }
  list(collection, options) { return this.adapter.list(collection, options); }
  listPage(collection, options) { return this.adapter.listPage(collection, options); }
  get(collection, id) { return this.adapter.get(collection, id); }
  create(collection, record, options) { return this.adapter.create(collection, record, options); }
  update(collection, id, changes, options) { return this.adapter.update(collection, id, changes, options); }
  remove(collection, id, options) { return this.adapter.remove(collection, id, options); }
  deleteAllForCurrentUser() { return this.adapter.deleteAllForCurrentUser(); }
}
