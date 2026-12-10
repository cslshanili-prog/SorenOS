import { describe, expect, it } from 'vitest';
import { classifySoreFile, describeOldFiles, formatFilesForModel, isSoreTextFile, looksLikeText, readSoreTextFile, SORE_FILE_MAX_CHARS, toSoreAttachment } from './attachments';
import { toModelMessages } from './engine';
import type { AssistantMessage } from '../../types';

describe('Sore 文字檔附件', () => {
    it('分類：.md／.html 這些文字檔直接收，PDF／Word 說讀不了，沒見過的讀開頭再看', () => {
        expect(classifySoreFile({ name: 'README.md', type: '' })).toEqual({ kind: 'text' });
        expect(classifySoreFile({ name: '美化.HTML', type: 'text/html' })).toEqual({ kind: 'text' });
        expect(classifySoreFile({ name: 'notes.markdown' })).toEqual({ kind: 'text' });
        expect(classifySoreFile({ name: 'x', type: 'text/markdown' })).toEqual({ kind: 'text' });
        expect(classifySoreFile({ name: 'a.png', type: 'image/png' })).toEqual({ kind: 'image' });
        const pdf = classifySoreFile({ name: 'guide.pdf', type: 'application/pdf' });
        expect(pdf.kind).toBe('unreadable');
        expect(pdf.kind === 'unreadable' && pdf.reason).toContain('PDF');
        expect(classifySoreFile({ name: '說明.docx', type: '' }).kind).toBe('unreadable');
        expect(classifySoreFile({ name: 'clip.mp4', type: 'video/mp4' }).kind).toBe('unreadable');
        expect(classifySoreFile({ name: '沒副檔名', type: '' })).toEqual({ kind: 'sniff' });
        expect(classifySoreFile({ name: 'theme.vue', type: 'application/octet-stream' })).toEqual({ kind: 'sniff' });
    });

    it('像不像文字：NUL 或一堆亂碼就不是', () => {
        expect(looksLikeText('# 標題\n內容')).toBe(true);
        expect(looksLikeText('ab\u0000cd')).toBe(false);
        expect(looksLikeText('\uFFFD'.repeat(50) + 'abc')).toBe(false);
    });

    it('讀檔：文字照收，二進位丟出看得懂的原因', async () => {
        const md = new File(['# Hi\n\n- one'], 'note.md', { type: '' });
        expect((await readSoreTextFile(md)).text).toBe('# Hi\n\n- one');
        const bin = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0, 0, 0, 0x14])], 'blob', { type: '' });
        await expect(readSoreTextFile(bin)).rejects.toThrow('不是文字檔');
    });

    it('認得 .css／.txt／.json，不收別的', () => {
        expect(isSoreTextFile({ name: 'theme.CSS' })).toBe(true);
        expect(isSoreTextFile({ name: 'a.txt' })).toBe(true);
        expect(isSoreTextFile({ name: 'preset.json' })).toBe(true);
        expect(isSoreTextFile({ name: 'noext', type: 'text/css' })).toBe(true);
        expect(isSoreTextFile({ name: 'a.zip', type: 'application/zip' })).toBe(false);
    });

    it('Key 換成 [Key]，不截短字串長度以外的內容', () => {
        const key = 'abcdefghijklmnopqrstuvwxyz123456';
        const f = toSoreAttachment('a.txt', `apiKey: "${key}"\n其他 sk-ABCDEFGHIJKLMNOP1234\n.sully-chat-header { color: red; }`, [key]);
        expect(f.text).not.toContain(key);
        expect(f.text).not.toContain('sk-ABCDEFGHIJKLMNOP1234');
        expect(f.text).toContain('.sully-chat-header');
    });

    it('太長就截，記下截過', () => {
        const f = toSoreAttachment('big.css', 'a'.repeat(SORE_FILE_MAX_CHARS + 10));
        expect(f.text.length).toBe(SORE_FILE_MAX_CHARS);
        expect(f.truncated).toBe(true);
        expect(formatFilesForModel([f])).toContain('太長只附了前');
    });

    it('只有最近兩則帶檔案的訊息送全文，更早的只說附了什麼', () => {
        const mk = (id: string, name: string): AssistantMessage => ({ id, role: 'user', text: `看 ${name}`, at: 0, files: [{ name, text: `/* ${name} */\n.x{}` }] });
        const history = [mk('1', 'old.css'), mk('2', 'mid.css'), mk('3', 'new.css')];
        const out = toModelMessages(history).map(m => m.content as string);
        expect(out[0]).toContain(describeOldFiles(history[0].files!));
        expect(out[0]).not.toContain('/* old.css */');
        expect(out[1]).toContain('/* mid.css */');
        expect(out[2]).toContain('【附件：new.css（2 行）】');
    });
});
