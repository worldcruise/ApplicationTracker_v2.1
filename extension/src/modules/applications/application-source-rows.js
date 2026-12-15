// The occurrence number distinguishes duplicate legacy rows without a saved ID.
export function applicationSourceRows(records) {
  const counts = new Map();
  return records.map(record => {
    const key = encodeURIComponent([
      record.jobTitle, record.jobLink, record.companyLink, record.date, record.profileName,
    ].join('\0'));
    const occurrence = counts.get(key) || 0;
    counts.set(key, occurrence + 1);
    return { ...record, id: record.id ?? `local:${occurrence}:${key}` };
  });
}
