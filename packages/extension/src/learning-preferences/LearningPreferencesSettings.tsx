import { Button } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { Heading } from '@astryxdesign/core/Heading';
import { HStack } from '@astryxdesign/core/HStack';
import { Link } from '@astryxdesign/core/Link';
import { Switch } from '@astryxdesign/core/Switch';
import { Table, proportional, type TableColumn } from '@astryxdesign/core/Table';
import { Text } from '@astryxdesign/core/Text';
import { Toolbar } from '@astryxdesign/core/Toolbar';
import { VStack } from '@astryxdesign/core/VStack';
import { useState } from 'react';
import { useLiveData } from '../expeditions/data';
import { expeditionHref } from '../expeditions/links';
import { useTour } from '../onboarding/useTour';
import { LEARNING_PREFERENCES, type LearningPreferenceChange } from './messages';
import { readLearningPreferences } from './state';

type Row = Awaited<ReturnType<typeof readLearningPreferences>>['active'][number];
const means = (row: Row) => row.kind === 'merging' ? '—' : row.side === 'learning' ? 'Learning' : 'Non-learning';

export function LearningPreferencesSettings() {
  const result = useLiveData(readLearningPreferences);
  const { active = [], removed = [], enabled = true } = result?.data ?? {};
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const tour = useTour('settings', { ready: !!result });

  async function change(input: LearningPreferenceChange) {
    setBusy(true);
    setError(false);
    try {
      if (await chrome.runtime.sendMessage({ type: LEARNING_PREFERENCES, ...input }) !== true) setError(true);
    } catch { setError(true); }
    finally { setBusy(false); }
  }

  const columns: TableColumn<Row>[] = [
    { key: 'statement', header: 'Preference', width: proportional(2.25) },
    { key: 'kind', header: 'About', renderCell: ({ kind }) => kind === 'learning' ? 'Learning' : 'Merging' },
    { key: 'side', header: 'Means', width: proportional(1.5), renderCell: means },
    { key: 'basedOn', header: 'Based on', width: proportional(2), renderCell: (row) => row.expeditions.length ? (
      <Collapsible defaultIsOpen={false} trigger={`${row.expeditions.length} ${row.expeditions.length === 1 ? 'Expedition' : 'Expeditions'}`}>
        <VStack gap={1}>
          {row.expeditions.map(({ id, sourceId, title }) => <Link key={sourceId} hasUnderline href={expeditionHref(id)}>{title}</Link>)}
        </VStack>
      </Collapsible>
    ) : 'No longer available' },
    { key: 'id', header: 'Actions', width: proportional(1.5), renderCell: ({ id, statement }) => (
      <Button label="Remove" aria-label={`Remove: ${statement}`} variant="destructive" size="sm" isDisabled={busy}
        onClick={() => void change({ action: 'remove', id })} />
    ) },
  ];

  return (
    <VStack as="section" aria-labelledby="learning-preferences" gap={4}>
      <VStack gap={2} data-tour="learned-preferences">
        <Heading level={2} id="learning-preferences">What Trailmap learned from you</Heading>
        {!result && <Text type="supporting">Loading preferences…</Text>}
        {result?.error && <Text role="alert">Could not load preferences. Try reloading Settings.</Text>}
        {result?.data && (active.length
          ? <Table data={active} columns={columns} idKey="id" density="compact" verticalAlign="top" />
          : <Text type="supporting">No preferences yet. Trailmap starts learning after three label changes or three decisions about merging Expeditions.</Text>)}
      </VStack>
      <VStack data-tour="learn-from-corrections">
        <Switch label="Learn from my corrections" value={enabled} isDisabled={busy || !result?.data}
          description="Turn this off to keep your preferences without learning new ones, applying them to wrap-ups, or reviewing recent Expeditions."
          onChange={(enabled) => void change({ action: 'set-enabled', enabled })} />
      </VStack>
      <VStack gap={2} data-tour="manage-preferences">
        <Toolbar label="Manage organising preferences" size="sm" startContent={
          <Button label="Reset all" variant="destructive" size="sm" isDisabled={busy || (!active.length && !removed.length)}
            onClick={() => void change({ action: 'reset' })} />
        } />
        <Collapsible defaultIsOpen={false} trigger={`Removed (${removed.length})`}>
          {removed.length ? <VStack gap={1}>
            {removed.map(({ id, statement }) => <HStack key={id} gap={2} align="center" justify="between">
              <Text>{statement}</Text>
              <Button label="Restore" aria-label={`Restore: ${statement}`} variant="secondary" size="sm" isDisabled={busy}
                onClick={() => void change({ action: 'restore', id })} />
            </HStack>)}
          </VStack> : <Text type="supporting">No removed preferences.</Text>}
        </Collapsible>
      </VStack>
      {error && <Text role="alert">Could not save the change. Try again.</Text>}
      {tour.element}
    </VStack>
  );
}
