import {describe, expect, it} from 'vitest';
import {parseImapListLine} from '../imapList';

describe('parseImapListLine', () => {
  it.each([
    ['* LIST (\\HasNoChildren) "/" INBOX', {path: 'INBOX', delimiter: '/', attributes: ['\\HasNoChildren']}],
    [
      '* LIST (\\HasNoChildren \\Sent) "/" "[Gmail]/Sent Mail"',
      {path: '[Gmail]/Sent Mail', delimiter: '/', attributes: ['\\HasNoChildren', '\\Sent']},
    ],
    ['* LIST (\\Drafts) "." INBOX.Entw&APw-rfe', {path: 'INBOX.Entw&APw-rfe', delimiter: '.', attributes: ['\\Drafts']}],
    ['* LIST () NIL "Flach"', {path: 'Flach', delimiter: null, attributes: []}],
    ['* list (\\trash) "/" "Papierkorb"', {path: 'Papierkorb', delimiter: '/', attributes: ['\\trash']}],
    ['* LIST (\\HasNoChildren) "/" "Say \\"hi\\""', {path: 'Say "hi"', delimiter: '/', attributes: ['\\HasNoChildren']}],
    ['* LIST (\\HasNoChildren) "/" "Back\\\\slash"', {path: 'Back\\slash', delimiter: '/', attributes: ['\\HasNoChildren']}],
    ['* LIST (\\Noselect) "/" "[Gmail]"', {path: '[Gmail]', delimiter: '/', attributes: ['\\Noselect']}],
    ['* LIST (\\HasNoChildren) "/" INBOX  ', {path: 'INBOX', delimiter: '/', attributes: ['\\HasNoChildren']}],
  ])('%s', (line, expected) => {
    expect(parseImapListLine(line)).toEqual(expected);
  });

  it.each([
    '',
    '* OK Server ready',
    'A2 OK LIST completed',
    '* LIST (\\HasNoChildren) "/" {5}',
    '* LIST (\\HasNoChildren) "/" ""',
    '* STATUS INBOX (MESSAGES 3)',
    '* LSUB (\\HasNoChildren) "/" INBOX',
  ])('ignoriert %j', (line) => {
    expect(parseImapListLine(line)).toBeNull();
  });

  it('lehnt zu lange Namen ab', () => {
    expect(parseImapListLine(`* LIST () "/" "${'a'.repeat(256)}"`)).toBeNull();
    expect(parseImapListLine(`* LIST () "/" "${'a'.repeat(255)}"`)).not.toBeNull();
  });

  it('lehnt Steuerzeichen im Namen ab', () => {
    expect(parseImapListLine('* LIST () "/" "a\u0001b"')).toBeNull();
  });
});
