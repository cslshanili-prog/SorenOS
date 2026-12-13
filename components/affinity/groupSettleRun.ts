/**
 * 群聊的好感度結算跑在 App 裡的那一半（plans/affinity.md 13.1）：一輪結束時（GroupChat 的 finally）叫一次。
 * 誰該算、對誰、哪幾則照 utils/affinity/groupSettle.ts；每一位用他自己那條線的核心上下文、自己的情緒 API。
 * 失敗只記日誌，不擋群聊。
 */
import type { APIConfig, CharacterProfile, GroupProfile, UserProfile } from '../../types';
import { DB } from '../../utils/db';
import { ContextBuilder } from '../../utils/context';
import { lineFor, lineView } from '../../utils/chatLine';
import { personaNameForKey, profileForPersonaKey } from '../../utils/userPersona';
import { resolveCharacterMeterApi } from '../../utils/characterApi';
import { GROUP_SETTLE_NOTE, planGroupSettle } from '../../utils/affinity/groupSettle';
import { runAffinityOnlyEval } from '../../utils/affinity/evalRun';
import { affinityOn } from '../../utils/affinity/registry';

export async function settleGroupRoundAffinity(args: {
    group: GroupProfile;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    roundFrom: number;
    fallbackKey: string;
}): Promise<void> {
    const { group, characters, profileBase, apiConfig } = args;
    try {
        const members = characters.filter(c => group.members.includes(c.id) && affinityOn(c));
        if (!members.length) return;
        const { messages } = await DB.getRecentGroupMessagesWithCount(group.id, 80);
        const items = planGroupSettle({
            members, mutedIds: group.mutedMemberIds, msgs: messages, roundFrom: args.roundFrom,
            fallbackKey: args.fallbackKey, personaName: key => personaNameForKey(profileBase, key),
        });
        await Promise.all(items.map(async item => {
            const base = members.find(m => m.id === item.memberId);
            if (!base) return;
            const view = lineView(base, lineFor(base, item.personaKey));
            const user = profileForPersonaKey(profileBase, item.personaKey);
            const otherName = user.name || '你';
            const api = resolveCharacterMeterApi(base, apiConfig);
            if (!api.baseUrl) return;
            let context = '';
            try {
                context = ContextBuilder.buildCoreContext(view, user, true);
            } catch {
                context = `你是${base.name}。\n${base.systemPrompt || ''}`;
            }
            await runAffinityOnlyEval(view, otherName, context, [], api, {
                scene: 'group', appName: '群聊', messageIds: item.messageIds,
                historyText: item.historyText,
                historyTitle: `群聊「${group.name}」最近的對話`,
                sceneNote: GROUP_SETTLE_NOTE(base.name, otherName),
            });
        }));
    } catch (e: any) {
        console.warn('💞 [Affinity] group settle failed (non-fatal):', e?.message);
    }
}
