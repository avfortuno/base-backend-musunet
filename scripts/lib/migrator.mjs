import { createHash } from 'node:crypto'
export function checksum(content) {
  return createHash('sha256')
    .update(String(content).replace(/\r\n/g, '\n'))
    .digest('hex')
}
export async function migrate({ files, read, applied, apply }) {
  const ordered = [...files].sort()
  if (new Set(ordered).size !== ordered.length)
    throw Error('Migraciones duplicadas')
  const appliedMap =
    applied instanceof Map ? new Map(applied) : new Map(Object.entries(applied ?? {}))
  for (const name of appliedMap.keys())
    if (!ordered.includes(name))
      throw Error('Migración aplicada ausente: ' + name)
  const prepared = []
  for (const file of ordered) {
    const content = await read(file)
    const sum = checksum(content)
    if (appliedMap.has(file) && String(appliedMap.get(file)).trim() !== sum)
      throw Error('Migración modificada: ' + file)
    prepared.push({
      file,
      content,
      sum,
      skip: appliedMap.has(file),
    })
  }
  const results = []
  for (const item of prepared) {
    if (item.skip) {
      results.push({ file: item.file, action: 'skipped', checksum: item.sum })
      continue
    }
    await apply(item.file, item.content, item.sum)
    appliedMap.set(item.file, item.sum)
    results.push({ file: item.file, action: 'applied', checksum: item.sum })
  }
  return results
}
