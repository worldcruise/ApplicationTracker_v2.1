const applicationsKey = 'appliedList';

export function createApplicationRepository(storage) {
  let tail = Promise.resolve();

  return {
    async read(relatedKeys = []) {
      const values = await storage.get([applicationsKey, ...relatedKeys]);
      const applications = values[applicationsKey] ?? [];
      if (!Array.isArray(applications)) {
        throw Object.assign(new Error('Saved application records could not be read.'), { code: 'CORRUPT_STORAGE' });
      }
      return { applications, values };
    },
    write(applications, relatedUpdates = {}) {
      return storage.set({ ...relatedUpdates, [applicationsKey]: applications });
    },
    runExclusive(task) {
      const result = tail.then(task);
      tail = result.catch(() => {});
      return result;
    },
  };
}
