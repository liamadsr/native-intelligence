// A video's tabs. Their ids are what links, the agent and the card's place use (`storyboard` is Scenes, `edit` the
// Timeline); only the names are the person's. The pages are Scenes.tsx, Cast.tsx and, in App.tsx, the Overview and the
// Timeline, which show the one player. A video always opens on its Overview, unless a link names another tab.

/** A video's pages, plus 'project': the page of the Studio project the video is in (CampaignPage.tsx), one level up. */
export type FilmPage = 'project' | 'overview' | 'storyboard' | 'cast' | 'edit';
export const filmPages: { id: Exclude<FilmPage, 'project'>; label: string }[] = [{ id: 'overview', label: 'Overview' }, { id: 'storyboard', label: 'Scenes' }, { id: 'cast', label: 'Cast' }, { id: 'edit', label: 'Timeline' }];
