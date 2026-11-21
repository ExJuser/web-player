import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [sectionSource, appSource, utilsSource, profileSource, stylesSource] = await Promise.all([
  read("src/ActorDashboardSection.tsx"),
  read("src/App.tsx"),
  read("src/actorUtils.ts"),
  read("shared/actorProfileMetadata.mjs"),
  read("src/styles.css"),
]);

test("演员详情页把合作索引接到合作区，并提供性别/排序/展开/同框入口", () => {
  assert.match(sectionSource, /collaborationByActor: ActorCollaborationIndex/);
  assert.match(sectionSource, /summarizeActorCollaborations/);
  assert.match(sectionSource, /sortActorCollaborators/);
  assert.match(sectionSource, /className="actor-collaboration"/);
  assert.match(sectionSource, /合作演员 \{collaborationSummary\.totalCount\} 位/);
  assert.match(sectionSource, /女演员/);
  assert.match(sectionSource, /男演员/);
  assert.match(sectionSource, /性别未收录/);
  assert.match(sectionSource, /展开全部（\$\{filteredCollaborators\.length\}）/);
  assert.match(sectionSource, /同框 \$\{collaborator\.sharedVideoIds\.length\} 部/);
  assert.match(sectionSource, /actor-active-collaborator-filter/);
  assert.match(sectionSource, /actor-collaborator-shared-line/);
  assert.match(sectionSource, /最近同片 \{formatRelativeTime\(collaborator\.lastSharedModified\)\}/);
  assert.match(sectionSource, /ref=\{filmographyRef\}/);
});

test("同框筛选与标签/只看未看互斥，并在切换演员时复位", () => {
  assert.match(sectionSource, /collaborationInitialCount = 8/);
  assert.match(sectionSource, /collaborationBatchSize = 24/);
  assert.match(sectionSource, /setActiveCollaboratorId\(actorId\)/);
  assert.match(sectionSource, /setOnlyUnwatched\(false\)/);
  assert.match(sectionSource, /setActiveTag\(null\)/);
  assert.match(sectionSource, /activeCollaboratorVideoIds\.has\(entry\.video\.id\)/);
  assert.match(sectionSource, /setActiveCollaboratorId\(null\)/);
});

test("合作索引在演员归属的同一遍扫描中产出，且 UI 只消费这一份", () => {
  assert.match(appSource, /collaborationByActor=\{actorInsights\.collaborationByActor\}/);
  assert.match(utilsSource, /createActorCollaborationIndex/);
  assert.match(utilsSource, /recordActorCollaboration\(collaborationByActor, resolved\.actorIds\)/);
  assert.match(utilsSource, /return \{ actors, unresolvedVideos:[\s\S]*?collaborationByActor \}/);
  assert.match(profileSource, /export function resolveActorGender/);
  assert.match(profileSource, /isMaleActorProfile\(profile\) \{\s*return resolveActorGender\(profile\) === "male"/s);
});

test("合作区样式覆盖自适应多列/移动单列与深浅色", () => {
  assert.match(stylesSource, /\.actor-collaboration\s*\{/);
  assert.match(stylesSource, /\.actor-collaborator-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(280px, 1fr\)\)/s);
  assert.match(stylesSource, /\.actor-collaborator-card\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) auto/s);
  assert.match(stylesSource, /@media \(max-width: 560px\)[\s\S]*?\.actor-collaborator-grid[\s\S]*?grid-template-columns:\s*minmax\(0, 1fr\)/);
  assert.match(stylesSource, /\.app-shell\.theme-light \.actor-collaboration/);
  assert.match(stylesSource, /:root\[data-theme="light"\] \.actor-collaboration/);
  assert.match(stylesSource, /\.actor-collaborator-main \.actor-cover-source\s*\{[^}]*display:\s*none/s);
});
