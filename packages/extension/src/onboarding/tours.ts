import type { TourId } from './progress';

/** The glossary's one-line definitions, word for word (a unit test compares them with `GLOSSARY.md`). */
export const GLOSSARY_TERMS = {
  Expedition: 'One sitting of browsing around one question, from its first Visit until the user goes quiet or switches topic.',
  Trail: 'The path inside one Expedition: which search or link led to which page, drawn as a graph.',
  Thread: 'Research on one subject that spans several Learning Expeditions, possibly over days. Only Learning Expeditions join a Thread.',
  Concept: 'A named idea Trailmap found in your pages and notes, such as "Tombstone", with a short gloss and the pages that show it. It counts as learned, studied or seen, depending on the evidence.',
  'Concepts page': 'The graph of Concepts across Expeditions, with evidence for each Concept.',
  Learning: 'An Expedition in which the user was trying to understand something. Only Learning Expeditions get field notes or join Threads.',
  'Non-learning': "An Expedition with no lasting knowledge, such as shopping, booking or admin. It doesn't contribute evidence to the concept map.",
  'My notes': 'The user’s own Markdown for an Expedition: one text per Expedition, shown the same on every page of it. Trailmap never overwrites it, and forgetting a Visit keeps it.',
} as const;

export type TourStepCopy = {
  /** The `data-tour` attribute value of the element the step points at. */
  target: string;
  title: string;
  body: string;
};

export const tourTarget = (target: string) => `[data-tour="${target}"]`;

export const tourSteps: Record<TourId, readonly TourStepCopy[]> = {
  sidepanel: [
    { target: 'live-trail', title: 'Your live Trail',
      body: `${GLOSSARY_TERMS.Trail} Here it grows as you browse, so you can see where you are.` },
    { target: 'this-page', title: 'This page',
      body: 'The page you are on and the Expedition it belongs to.' },
    { target: 'my-notes', title: 'My notes',
      body: `${GLOSSARY_TERMS['My notes']}` },
    { target: 'page-actions', title: 'Star, Split, Forget',
      body: 'Star marks a key page. The ⋯ menu splits an Expedition at this page, moves it, or forgets a page, a site or a whole Expedition.' },
  ],
  expeditions: [
    { target: 'expedition-card', title: 'Expeditions, by date',
      body: `The Expeditions page is your home page. ${GLOSSARY_TERMS.Expedition} Each card is one Expedition, under the date it started.` },
    { target: 'thread-card', title: 'Threads',
      body: GLOSSARY_TERMS.Thread },
    { target: 'non-learning', title: 'Learning and Non-learning',
      body: `${GLOSSARY_TERMS.Learning} ${GLOSSARY_TERMS['Non-learning']} Non-learning Expeditions wait in this collapsed subsection of each date.` },
    { target: 'ask', title: 'Ask your Expeditions',
      body: 'Ask a question and get an answer from your own pages and notes, with the sources it came from.' },
    { target: 'digest', title: 'Weekly digest',
      body: 'Once a week Trailmap writes a short digest of the Learning Expeditions you closed, and the Concepts that were new.' },
  ],
  expedition: [
    { target: 'trail', title: 'The Trail',
      body: `${GLOSSARY_TERMS.Trail} Select a stop to review it. Dashed lines lead to pages you skipped.` },
    { target: 'my-notes', title: 'My notes',
      body: GLOSSARY_TERMS['My notes'] },
    { target: 'field-notes', title: 'Field notes',
      body: 'Field notes are written by your model when a Learning Expedition closes. They are generated, so they can change. Put your own words in My notes instead.' },
  ],
  concepts: [
    { target: 'concept-map', title: 'The Concepts page',
      body: `${GLOSSARY_TERMS['Concepts page']} ${GLOSSARY_TERMS.Concept}` },
    { target: 'concept-strength', title: 'Learned, studied, seen',
      body: 'Learned: you wrote or highlighted it. Studied: it is a main topic of a page you read. Seen: it only appeared on a page, so it stays faded and off the map until you ask to see it.' },
    { target: 'concept-details', title: 'Where did I learn this?',
      body: 'Choose a Concept to see its evidence pages. If Trailmap got one wrong, “I didn’t learn this” hides it; the evidence is kept and you can undo it.' },
  ],
  thread: [
    { target: 'thread-sessions', title: 'Sessions',
      body: `${GLOSSARY_TERMS.Thread} Each session here is one of its Expeditions.` },
    { target: 'living-note', title: 'The living note',
      body: 'The living note combines the field notes of every Expedition in the Thread. It is rewritten as new sessions join.' },
    { target: 'thread-actions', title: 'Organise the Thread',
      body: 'Rename it, merge it into another Thread, split it, or mark it done.' },
  ],
};
