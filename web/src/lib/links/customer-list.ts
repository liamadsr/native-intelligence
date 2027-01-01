/** The file a customer list's link takes, read into records the importer takes. Server only. */
import { contactFileRecords, readContactFile } from '@/lib/crm/import/file'
import type { ImportRecord } from '@/lib/crm/import/record'

export const LIST_MAX_BYTES = 5 * 1024 * 1024

export async function readCustomerList(file: FormDataEntryValue | null): Promise<{ ok: true; records: ImportRecord[] } | { ok: false; why: 'unread' | 'empty' | 'large' }> {
  if (!file || typeof file === 'string' || !file.size) return { ok: false, why: 'unread' }
  if (file.size > LIST_MAX_BYTES) return { ok: false, why: 'large' }
  const read = await readContactFile(new Uint8Array(await file.arrayBuffer()), file.name)
  if (!read.ok) {
    // Its own words are for the agent to pass on, so only the log has them.
    console.info('[links] customer list not read:', read.error)
    return { ok: false, why: 'unread' }
  }
  const records = contactFileRecords(read)
  return records.length ? { ok: true, records } : { ok: false, why: 'empty' }
}
