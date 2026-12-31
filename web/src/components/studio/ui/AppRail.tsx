// A video's tabs (the Studio's design, 12-30): Overview, Scenes, Cast, Timeline, in the app's own tab row at the top of
// its card (components/views/page-tabs.tsx DetailTabs), with what the open tab offers at the row's right end.
//
//   Levels   The Studio has three, named by the card header's breadcrumb (Liam, 12-10: "Studio › Project › Video"):
//            the Studio's home (ProjectChooser.tsx), a Studio project's page (CampaignPage.tsx), and a video. Only a
//            video has these.
//   Ids      the pages keep the ids links, the agent and the card's place use (overview, storyboard, cast, edit);
//            only their names are new (FilmPages.tsx filmPages).
import React from 'react';
import { DetailTabs } from '@/components/views/page-tabs';
import { filmPages, type FilmPage } from './FilmPages';

export function AppRail({ page, locked, openPage, counts = {}, end }: { page: FilmPage; locked: boolean; openPage: (page: FilmPage) => void; counts?: Partial<Record<FilmPage, number>>; end?: React.ReactNode }) {
  return <DetailTabs label="Video" data-studio-rail="" value={page as Exclude<FilmPage, 'project'>} onChange={id => { if (!locked && id !== page) openPage(id); }}
    tabs={filmPages.map(p => ({ id: p.id, label: p.label, count: counts[p.id] ?? null, data: { 'data-rail-item': p.id } }))}
    after={end ? <div className="ni-studio sx-tabs-end" data-studio-tabs-end="">{end}</div> : null} />;
}
