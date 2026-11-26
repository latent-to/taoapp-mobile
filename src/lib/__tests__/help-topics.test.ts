import { helpTopic, helpTopics, type HelpTopicId } from '@/src/lib/help-topics';

const ids = Object.keys(helpTopics) as HelpTopicId[];

describe('help topics', () => {
    it('covers every topic with a title and at least one paragraph', () => {
        expect(ids.length).toBeGreaterThan(0);
        for (const id of ids) {
            const topic = helpTopic(id);
            expect(topic.title.trim()).not.toBe('');
            expect(topic.body.length).toBeGreaterThan(0);
            const texts = topic.body.flatMap(block =>
                typeof block === 'string' ? [block] : block.list
            );
            expect(texts.every(text => text.trim().length > 0)).toBe(true);
            // A list holds at least two choices; one would be a paragraph.
            for (const block of topic.body) {
                if (typeof block !== 'string') expect(block.list.length).toBeGreaterThan(1);
            }
        }
    });

    it('names the thing being explained rather than shouting an instruction', () => {
        for (const id of ids) {
            const { title } = helpTopic(id);
            expect(title).not.toMatch(/[.!?]$/);
            expect(title.split(' ').length).toBeLessThanOrEqual(5);
        }
    });

    it('reserves the warning tone for secrets that cannot be recovered', () => {
        expect(helpTopic('seed-phrase').tone).toBe('warning');
        expect(helpTopic('key-type').tone).toBe('help');
    });
});
