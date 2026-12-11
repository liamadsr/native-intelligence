// A video's pages, as tabs across the top of the page (Liam, 11-24, of the column of icons down its left edge: "the
// side panel … look kinda crazy and I don't like how the buttons are just floating on the sides"; he chose tabs on
// top). The app's sub-nav beside its own rail switches between Outreach's pages, the Studio one of them, so this is
// where the Studio's own navigation lives.
//
//   Levels   The Studio has three, named by the card header's breadcrumb (Liam, 12-10: "Studio › Project › Video"):
//            the Studio's home (every Studio project and video: ProjectChooser.tsx), a Studio project's page
//            (CampaignPage.tsx), and a video. Only a video has pages, so only a video shows this row.
//   What     The video's pages in the order a video is made: Script, Cast, Storyboard, Edit (FilmPages.tsx). Any of
//            them leaves Apps setup. Navigation only: the Edit page's tools stay on the Edit page.
//   Look     the app's page tabs (components/views/page-tabs.tsx: a 28px pill per page, 13px text, the page on screen
//            filled, in a 48px row 10px from the card's corner), drawn by studio.css because the Studio's own button
//            rules win over utility classes, 4px apart like the app's. The page on screen is `aria-current="page"`;
//            each tab's name is its tooltip.
//
// First in the column and in the reading order: a page's navigation comes before its content. The tests still find
// it by `data-studio-rail` and its tabs by `data-rail-item` (the page's id: overview, cast, storyboard, edit).
import React from 'react';
import { filmPages, type FilmPage } from './FilmPages';

function Tab({ id, text, current, disabled, onClick }: { id: string; text: string; current: boolean; disabled?: boolean; onClick: () => void }) {
  return <button type="button" className={`studio-tab${current ? ' active' : ''}`} data-rail-item={id} aria-current={current ? 'page' : undefined}
    title={text} disabled={disabled} onClick={onClick}>{text}</button>;
}

export function AppRail({ page, locked, openPage }: { page: FilmPage; locked: boolean; openPage: (page: FilmPage) => void }) {
  return <nav className="studio-tabs" aria-label="Video pages" data-studio-rail="">
    {filmPages.map(p => <Tab key={p.id} id={p.id} text={p.label} current={page === p.id} disabled={locked} onClick={() => openPage(p.id)} />)}
  </nav>;
}
