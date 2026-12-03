import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 劇情裡的人可以來去（plans/story-cast-flow.md）：劇情頁接線
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const session = read('../components/date/story/StoryTheaterSession.tsx');
const editor = read('../components/date/story/StoryTheaterEditor.tsx');
const sendBody = session.slice(session.indexOf('const send = useCallback'), session.indexOf('}, [actors, addToast, affinityDrafts'));

describe('劇情來去接線', () => {
    it('這一段的名單：重新生成照那一段開始時的，其他照現在的；用戶那段與回覆都記 theaterOnStage', () => {
        expect(sendBody).toMatch(/isReroll \? \(messageOnStage\(rerollTarget\) \?\? messageOnStage\(previousUser\)\)/);
        expect(sendBody.match(/theaterOnStage: turnOnStage/g)?.length).toBeGreaterThanOrEqual(2);
    });
    it('提示詞只給在場的：檔案塊、名字、好感、羈絆底線；誰不在、錯過什麼另給一段', () => {
        expect(sendBody).toContain('buildActorContexts(modelText, history, stageActors)');
        expect(sendBody).toContain('characterNames: stageNames');
        expect(sendBody).toContain('buildStoryIdentityGuard(effectivePreset.document, promptIdentityName, stageNames');
        expect(sendBody).toMatch(/reconcileStoryAffinityScores\([\s\S]*stageActors\.map/);
        expect(sendBody).toMatch(/\}, stageActors\);/);
        expect(sendBody).toContain('buildCastNote({');
        expect(sendBody).toContain("formatStoryHistoryText(visibleHistory, promptIdentityName, { ids: actors.map(a => a.id), names: castNames })");
    });
    it('標籤一律剝掉、設定開著才套用；鏡像與記憶整理只給在場的', () => {
        expect(sendBody).toContain('extractCastTags(generatedFull)');
        expect(sendBody).toContain('castAutoOf(promptEntry) && actors.length > 1 ? applyCastTags(');
        expect(sendBody).toContain("onStage: turnOnStage });");
        expect(sendBody).toContain('applyActorMemoryPipeline(turnOnStage)');
        expect(session).toMatch(/scene\.onStage && entry\.characterIds\.includes\(rawActor\.id\) && !scene\.onStage\.includes\(rawActor\.id\) && !presentCharacterIds\.includes\(rawActor\.id\)/);
    });
    it('歸檔以最新的劇情為底，不會蓋掉剛改的在場名單', () => {
        expect(session).toContain('const base = entryRef.current;\n            const next: StoryTheaterEntry = {\n                ...base,');
    });
    it('頂端演員列、撤回、設定兩格', () => {
        expect(session).toContain("data-testid='story-cast-picker'");
        expect(session).toContain('undoCastFor(message)');
        expect(editor).toContain("update('castAuto', value ? undefined : false)");
        expect(editor).toContain("update('returnKnowledge', 'gist')");
    });
});
