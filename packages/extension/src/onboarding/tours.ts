import type { TourId } from './progress';

/** Plain-language introductions for the last setup step. */
export const TERM_INTROS = {
  Expedition: 'When you browse to answer one question, those pages go into one Expedition until you pause or switch topics.',
  Trail: 'Follow your searches and links to see how you reached each page in an Expedition.',
  Thread: 'You can pick up the same topic another day and keep your Learning Expeditions together in a Thread.',
  Concept: 'A Concept is an idea from your pages or notes, with a short explanation and the sources where you found it.',
  'Concepts page': 'See how ideas from your Expeditions connect and where you learned them.',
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
      body: 'Follow your Trail to see which searches and links brought you here. For the whole day, open Visits.' },
    { target: 'this-page', title: 'This page',
      body: 'See which page you’re on and open the Expedition it belongs to.' },
    { target: 'my-notes', title: 'My notes',
      body: 'Jot down what you’re learning in My notes. You’ll see the same notes on every page in this Expedition.' },
    { target: 'page-actions', title: 'Star, Split, Forget',
      body: 'Star a page you want to mark as important. Use the menu to split your Expedition here, move this page, or forget a page, site or Expedition.' },
  ],
  expeditions: [
    { target: 'expedition-card', title: 'Expeditions, by date',
      body: 'On the Expeditions page, each Expedition brings together the pages you browsed around one question. Cards are grouped by when you finished, or when you started if you’re still browsing.' },
    { target: 'thread-card', title: 'Threads',
      body: 'When you come back to a topic, a Thread keeps your related Learning Expeditions together.' },
    { target: 'non-learning', title: 'Learning and Non-learning',
      body: 'When you browse to understand something, your Learning Expedition can get field notes. Open Non-learning to find things like shopping or bookings.' },
    { target: 'ask', title: 'Ask your Expeditions',
      body: 'Ask a question about something you looked up. You’ll get an answer from your pages and notes, with links to the sources.' },
    { target: 'digest', title: 'Weekly digest',
      body: 'Catch up on your Learning Expeditions and the new Concepts you found last week.' },
  ],
  expedition: [
    { target: 'trail', title: 'The Trail',
      body: 'Trace how you got from one page to the next, and select any stop to revisit it. Dashed lines lead to pages you skipped.' },
    { target: 'my-notes', title: 'My notes',
      body: 'Keep what you learned in your own words. Trailmap never rewrites My notes.' },
    { target: 'field-notes', title: 'Field notes',
      body: 'After you finish a Learning Expedition, your model can write field notes to recap it. They can change, so keep your own takeaways in My notes.' },
  ],
  concepts: [
    { target: 'concept-map', title: 'The Concepts page',
      body: 'Each point is a Concept, an idea from your pages or notes. Follow the lines to see how ideas from your Expeditions connect.' },
    { target: 'concept-strength', title: 'Learned, studied, seen',
      body: 'Solid points show ideas you learned or studied, for example by writing about them or reading a page that explains them. Ideas you only saw are hidden by default and look faded when shown.' },
    { target: 'concept-details', title: 'Where did I learn this?',
      body: 'Pick a Concept to see where you learned about it. If it doesn’t belong, choose “I didn’t learn this” to hide it without deleting the evidence.' },
  ],
  settings: [
    { target: 'learned-preferences', title: 'What Trailmap learned from you',
      body: 'When you change an Expedition’s label, you teach Trailmap what counts as Learning for you. This table shows the preferences it learned and the Expeditions they came from.' },
    { target: 'learn-from-reclassifications', title: 'Choose whether to learn',
      body: 'You can turn this off at any time. Your preferences stay here, but Trailmap stops using them.' },
    { target: 'manage-preferences', title: 'Keep what fits',
      body: 'Use Remove if a preference doesn’t fit how you browse. You can find it under Removed and choose Restore if you change your mind.' },
  ],
  thread: [
    { target: 'thread-sessions', title: 'Sessions',
      body: 'See the Learning Expeditions you made while exploring this topic. Your Thread keeps them together, even across days.' },
    { target: 'living-note', title: 'The living note',
      body: 'Catch up on what you learned without rereading every set of field notes. The living note updates as Expeditions join your Thread.' },
    { target: 'thread-actions', title: 'Organise the Thread',
      body: 'Rename, merge or split your Thread as your research changes, or mark it done when you’re finished.' },
  ],
};
