'use client'

/**
 * Settings → Custom fields: the workspace's own fields on each kind that
 * takes them (the entity registry's `customFields` flag: contacts,
 * companies, tasks, projects, initiatives, documents). Pick a kind, see its
 * fields, add one with the same form a record's panel uses (AddFieldForm).
 * A deal's fields are its pipeline's columns, added in the pipeline.
 *
 * This is where a kind gets its FIRST field: a record's panel hides the
 * section while its kind has none (hide empty widgets).
 */
import { pageTabClass } from '@/components/views/page-tabs'
import { useCallback, useEffect, useState } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { AddFieldForm } from '@/components/crm/custom-fields-group'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import {
  CUSTOM_FIELD_ENTITIES,
  CUSTOM_FIELD_KIND_NOUNS,
  CUSTOM_FIELD_TYPE_LABELS as TYPE_LABEL,
  hasOptions,
  type CustomFieldDefinition,
  type CustomFieldEntity,
} from '@/lib/crm/custom-fields'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The kind picker: one pill per kind the registry gives fields, in its order. */
export function CustomFieldKindPicker({ value, onChange }: { value: CustomFieldEntity; onChange: (kind: CustomFieldEntity) => void }) {
  return (
    <div role="tablist" aria-label="Kind" className="flex flex-wrap gap-1">
      {CUSTOM_FIELD_ENTITIES.map((kind) => (
        <button
          key={kind}
          type="button"
          role="tab"
          aria-selected={kind === value}
          data-kind={kind}
          onClick={() => onChange(kind)}
          className={pageTabClass(kind === value)}
        >
          {capitalize(CUSTOM_FIELD_KIND_NOUNS[kind].many)}
        </button>
      ))}
    </div>
  )
}

export function CustomFieldsSettingsView({ initialKind = 'action' }: { initialKind?: CustomFieldEntity }) {
  const { name } = useAssistantName()
  const [kind, setKind] = useState<CustomFieldEntity>(initialKind)
  const [state, setState] = useState<{ kind: CustomFieldEntity; fields: CustomFieldDefinition[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)

  const load = useCallback(async (k: CustomFieldEntity) => {
    setError(null)
    try {
      const res = await fetch(`/api/account/custom-fields?entity_type=${k}`, { cache: 'no-store' })
      if (!res.ok) throw new Error('Could not load the fields')
      const json = (await res.json()) as { fields?: CustomFieldDefinition[] }
      setState({ kind: k, fields: json.fields ?? [] })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the fields')
    }
  }, [])

  useEffect(() => {
    void load(kind)
  }, [kind, load])

  const nouns = CUSTOM_FIELD_KIND_NOUNS[kind]
  const fields = state?.kind === kind ? state.fields : null

  return (
    <SettingsPage
      title="Custom fields"
      line={`Your own fields, like a renewal date on companies. ${name} can fill them in.`}
      action={
        <Button disabled={!fields || adding} onClick={() => setAdding(true)}>
          <Plus aria-hidden /> Add a field
        </Button>
      }
    >
      <CustomFieldKindPicker
        value={kind}
        onChange={(k) => {
          setKind(k)
          setAdding(false)
        }}
      />

      {error && <p role="alert" className="st-note is-warn !mt-6">{error}</p>}

      {!fields && !error && (
        <div className="mt-6" aria-label="Loading">
          <Skeleton className="h-48 w-full rounded-3xl" />
        </div>
      )}

      {fields && (
        <SettingsGroup title={`On ${nouns.many}`} className="mt-7">
          {fields.length === 0 && !adding && <SettingsRow label={<span className="font-normal">No fields on {nouns.many} yet.</span>} />}
          {fields.map((f) => (
            <div key={f.id} className="st-row" data-custom-field={f.key}>
              <div className="st-t">
                <div className="st-l">{f.label}</div>
                {hasOptions(f.field_type) && f.options.length > 0 && (
                  <div className="st-hint truncate" title={f.options.join(', ')}>{f.options.join(', ')}</div>
                )}
              </div>
              <span className="st-hint !mt-0 shrink-0">{TYPE_LABEL[f.field_type]}</span>
            </div>
          ))}
          {adding && (
            <div className="-mx-4 py-3">
              <AddFieldForm
                entityType={kind}
                onDone={(added) => {
                  setAdding(false)
                  if (added) void load(kind)
                }}
              />
            </div>
          )}
        </SettingsGroup>
      )}
    </SettingsPage>
  )
}
