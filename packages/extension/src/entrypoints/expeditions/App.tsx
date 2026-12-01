import { Button } from '@astryxdesign/core/Button';
import { Collapsible } from '@astryxdesign/core/Collapsible';
import { DropdownMenu } from '@astryxdesign/core/DropdownMenu';
import { Grid } from '@astryxdesign/core/Grid';
import { Heading } from '@astryxdesign/core/Heading';
import { Link } from '@astryxdesign/core/Link';
import { HStack } from '@astryxdesign/core/HStack';
import { Text } from '@astryxdesign/core/Text';
import { Toolbar } from '@astryxdesign/core/Toolbar';
import { VStack } from '@astryxdesign/core/VStack';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import type { Expedition } from '@trailmap/shared';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { readDigestPanel } from '../../digest/read';
import { localTimeZone } from '../../digest/week';
import { useLiveData } from '../../expeditions/data';
import { expeditionHref, threadHref } from '../../expeditions/links';
import { planOrganisation, type OrganisationPlan } from '../../expeditions/organise';
import { readRecentChanges } from '../../expeditions/recent';
import { expeditionsDateSections, type ExpeditionsDateSection } from '../../expeditions/sections';
import { useExpeditionsCorrection } from '../../expeditions/useExpeditionsCorrection';
import { readRelabelSuggestions } from '../../learning-preferences/state';
import { sessionEnd } from '../../threads/model';
import { expeditionsCardTime, readExpeditionsResearch } from '../../threads/read';
import { ExampleExpeditions } from '../../onboarding/ExampleExpeditions';
import { useTour } from '../../onboarding/useTour';
import { TrailmapShell } from '../../ui/TrailmapShell';
import { AskBox } from './AskBox';
import { DigestSection } from './DigestSection';
import { ExpeditionCardContent } from './ExpeditionCard';
import { ExpeditionsSearch } from './ExpeditionsSearch';
import { OrganiseCard, type DropChoice } from './OrganiseCard';
import { RecentChanges } from './RecentChanges';
import { SuggestionRows } from './SuggestionRows';
import { ThreadCardContent } from './ThreadCards';

function Cards<T>({ items, renderCard }: { items: T[]; renderCard: (item: T) => ReactNode }) {
  const wide = useMediaQuery('(min-width: 64rem)');
  const medium = useMediaQuery('(min-width: 40rem)');
  return <Grid columns={wide ? 3 : medium ? 2 : 1} gap={4}>{items.map(renderCard)}</Grid>;
}

function DateSection<T>({ section, renderCard, renderNonLearning }: {
  section: ExpeditionsDateSection<T, Expedition>; renderCard: (item: T) => ReactNode; renderNonLearning: (item: Expedition) => ReactNode;
}) {
  const id = useId();
  const heading = <Heading level={3} id={id}>{section.items.length > 0 ? `${section.label} (${section.items.length})` : section.label}</Heading>;
  const body = (
    <>
      {section.items.length > 0 && <Cards items={section.items} renderCard={renderCard} />}
      {section.nonLearning.length > 0 && (
        <VStack data-tour="non-learning">
          <Collapsible defaultIsOpen={false} trigger={<Heading level={4}>Non-learning ({section.nonLearning.length})</Heading>}>
            <VStack paddingBlockStart={2}><Cards items={section.nonLearning} renderCard={renderNonLearning} /></VStack>
          </Collapsible>
        </VStack>
      )}
    </>
  );
  return (
    <VStack as="section" aria-labelledby={id} gap={2}>
      {section.collapsed ? (
        <Collapsible defaultIsOpen={false} trigger={heading}>
          <VStack paddingBlockStart={2} gap={4}>{body}</VStack>
        </Collapsible>
      ) : <>{heading}{body}</>}
    </VStack>
  );
}

export function App() {
  const result = useLiveData(readExpeditionsResearch);
  const { items = [], nonLearning = [], targets = [], merges, noted } = result?.data ?? {};
  const sections = useMemo(() => expeditionsDateSections(result?.data?.items ?? [], expeditionsCardTime,
    result?.data?.nonLearning ?? [], sessionEnd, Date.now(), localTimeZone()), [result?.data]);
  const recent = useLiveData(readRecentChanges)?.data ?? [];
  const relabels = useLiveData(readRelabelSuggestions)?.data;
  const digestResult = useLiveData(readDigestPanel);
  const digest = digestResult?.data;
  const digestLoaded = digestResult !== undefined;
  const { run, busy, feedback } = useExpeditionsCorrection();
  const emptyPage = !!result?.data && !items.length && !nonLearning.length;
  const tour = useTour('expeditions', { ready: !!result?.data && !!digestLoaded, empty: emptyPage });
  const [selecting, setSelecting] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const selectButton = useRef<HTMLButtonElement>(null);
  const searchRegion = useRef<HTMLElement>(null);
  const focusSearch = useCallback(() => searchRegion.current?.querySelector('input')?.focus(), []);
  const standalone = [...items.flatMap((item) => item.kind === 'expedition' ? [item.expedition] : []), ...nonLearning];
  const threadCards = items.filter((item) => item.kind === 'thread');
  const selectedThreads = threadCards.filter(({ thread }) => selection.includes(thread.id));
  const selectedExpeditions = standalone.filter(({ id }) => selection.includes(id));
  const selected = [...selectedExpeditions, ...selectedThreads.flatMap(({ members }) => members)];
  const count = selectedExpeditions.length + selectedThreads.length;

  function cancel() {
    setSelecting(false);
    setSelection([]);
    selectButton.current?.focus();
  }
  useEffect(() => {
    if (!selecting || busy) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented &&
        !(event.target instanceof Element && event.target.closest('[role="dialog"], [role="menu"]'))) cancel();
    };
    window.addEventListener('keydown', escape);
    return () => window.removeEventListener('keydown', escape);
  }, [selecting, busy]);

  function toggle(id: string) {
    setSelecting(true);
    setSelection((current) => current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]);
  }
  async function apply(plan: OrganisationPlan) {
    const saved = await run(plan);
    if (saved) cancel();
    return saved;
  }
  function button(label: string, plan: OrganisationPlan | null) {
    return <Button label={label} variant="secondary" isDisabled={busy || !plan} onClick={() => plan && void apply(plan)} />;
  }
  function dropChoices(sourceId: string, destination: Expedition[], threadId?: string): DropChoice[] {
    const source = standalone.find(({ id }) => id === sourceId);
    if (!source) return [];
    const pair = [source, ...destination];
    const group = threadId ? planOrganisation([source], { action: 'add', threadId }) : planOrganisation(pair, { action: 'start' });
    const merge = planOrganisation(pair, { action: 'merge' });
    return [
      ...(group ? [{ label: threadId ? 'Add to thread' : 'Start thread', plan: group }] : []),
      ...(merge ? [{ label: 'Merge into one expedition', plan: merge }] : []),
    ];
  }
  const addChoices = targets.flatMap(({ id, title }) => {
    const plan = planOrganisation(selectedExpeditions, { action: 'add', threadId: id });
    return plan ? [{ label: title, onClick: () => void apply(plan) }] : [];
  });
  const cardInteraction = { selecting, busy, toggle, run: apply };
  function expeditionCard(expedition: Expedition, suggestion?: Parameters<typeof SuggestionRows>[0]['group']) {
    return <OrganiseCard key={expedition.id} tour="expedition-card" id={expedition.id} title={expedition.title} href={expeditionHref(expedition.id)} {...cardInteraction}
      checked={selection.includes(expedition.id)} canDrag={expedition.endedAt !== null}
      dropChoices={(source) => dropChoices(source, [expedition])}
      suggestions={<SuggestionRows expedition={expedition} group={suggestion} merges={merges?.get(expedition.id)}
        relabel={relabels?.get(expedition.id)} busy={busy} run={run} />}>
      <ExpeditionCardContent expedition={expedition} noted={!!noted?.has(expedition.id)} />
    </OrganiseCard>;
  }

  function threadRelabelRows(members: Expedition[]) {
    const rows = members.flatMap((expedition) => {
      const relabel = relabels?.get(expedition.id);
      return relabel ? [<VStack key={expedition.id} gap={1}>
        <Link hasUnderline href={expeditionHref(expedition.id)}>{expedition.title}</Link>
        <SuggestionRows expedition={expedition} relabel={relabel} busy={busy} run={run} />
      </VStack>] : [];
    });
    return rows.length ? <VStack gap={2}>{rows}</VStack> : undefined;
  }

  return (
    <TrailmapShell title="Expeditions" section="expeditions" onFocusSearch={focusSearch}
      description="Revisit your Expeditions and Threads, organised by date.">
      <ExpeditionsSearch regionRef={searchRegion} ask={<AskBox />}>
        {!result && <Text>Loading your Expeditions…</Text>}
        {result?.error && <Text role="alert">Could not load your expeditions. Try reloading the page.</Text>}
        {emptyPage && <Text>Your expeditions will appear here as you browse.</Text>}
        {tour.examples && <ExampleExpeditions />}
        {digest && <DigestSection digests={digest.digests} working={digest.working} />}
        <RecentChanges changes={recent} busy={busy} undo={(id) => void run({ action: 'undo', correctionId: id })} />
        {(items.length > 0 || nonLearning.length > 0) && (
          <VStack as="section" gap={4} aria-labelledby="expeditions-heading">
            <HStack justify="between" align="center" gap={2} wrap="wrap">
              <Heading level={2} id="expeditions-heading">Browse by date</Heading>
              <Button ref={selectButton} label={selecting ? 'Cancel selection' : 'Select'} size="sm" aria-pressed={selecting}
                onClick={() => selecting ? cancel() : setSelecting(true)} isDisabled={busy} />
            </HStack>
            {feedback}
            {count > 0 && (
              <VStack as="section" aria-label="Expedition selection" gap={2}>
                <Text role="status" type="label">{count} selected</Text>
                <Toolbar label="Organise selected cards" size="sm" startContent={
                  <HStack gap={1} wrap="wrap">
                    {button('Start thread', planOrganisation(selected, { action: 'start' }))}
                    <DropdownMenu button={{ label: 'Add to thread…', variant: 'secondary', isDisabled: busy || !addChoices.length }} items={addChoices} />
                    {button('Merge into one expedition', planOrganisation(selected, { action: 'merge' }))}
                    {button('Mark as learning', planOrganisation(selected, { action: 'classify', kind: 'learning' }))}
                    {button('Mark as non-learning', planOrganisation(selected, { action: 'classify', kind: 'non_learning' }))}
                    <Button label="Cancel" variant="secondary" isDisabled={busy} onClick={cancel} />
                  </HStack>
                } />
              </VStack>
            )}
            {sections.map((section) => <DateSection key={section.key} section={section}
              renderNonLearning={(expedition) => expeditionCard(expedition)}
              renderCard={(item) => item.kind === 'expedition' ? expeditionCard(item.expedition, item.suggestion) : (
                <OrganiseCard key={item.thread.id} tour="thread-card" id={item.thread.id} title={item.thread.title} href={threadHref(item.thread.id)} {...cardInteraction}
                  checked={selection.includes(item.thread.id)} canDrag={false}
                  dropChoices={(source) => dropChoices(source, item.members, item.thread.id)}
                  suggestions={threadRelabelRows(item.members)}>
                  <ThreadCardContent thread={item.thread} count={item.members.length} />
                </OrganiseCard>
              )} />)}
          </VStack>
        )}
      </ExpeditionsSearch>
      {tour.element}
    </TrailmapShell>
  );
}
