// Interface strings in English and Finnish. The language follows the browser
// unless chosen in Settings. Dates use Finnish conventions in both languages.
import { useStore, storeText } from './store.ts';
import type { ItemType } from '../../core/types.ts';
import type { Lang } from '../lib/format.ts';

const en = {
  'app.name': 'Second Brain',
  'nav.today': 'Today',
  'nav.inbox': 'Inbox',
  'nav.notes': 'Notes',
  'nav.tasks': 'Tasks',
  'nav.calendar': 'Calendar',
  'nav.projects': 'Projects',
  'nav.study': 'Study',
  'nav.review': 'Weekly review',
  'nav.graph': 'Graph',
  'nav.search': 'Search',
  'nav.settings': 'Settings',
  'nav.trash': 'Trash',
  'nav.tags': 'Tags',
  'nav.capture': 'Capture',
  'nav.newNote': 'New note',
  'offline': 'Server not reachable',

  'capture.title': 'Quick capture',
  'capture.placeholder': 'What’s on your mind? The first line becomes the title; #tags work.',
  'capture.hint': 'Enter saves · Shift+Enter new line · Esc closes',
  'capture.saved': 'Captured to the inbox',
  'capture.savedShort': 'Saved ✓',
  'capture.windowHint': 'Saved items land in the inbox. Esc closes this window.',

  'inbox.subtitle': '{n} to process',
  'inbox.empty': 'Inbox zero. Press C anywhere to capture a thought.',
  'inbox.file': 'File as note',
  'inbox.task': 'Make task',
  'inbox.help': 'J/K move · Enter open · T make task · F file as note · Del delete',
  'inbox.filed': 'Filed “{title}”',
  'inbox.madeTask': '“{title}” is now a task',

  'notes.filter': 'Filter by title…',
  'notes.empty': 'Nothing here yet. Press N for a new note.',
  'notes.all': 'All',
  'notes.count': '{n} items',

  'item.untitled': 'Untitled',
  'item.edit': 'Edit',
  'item.done': 'Done',
  'item.delete': 'Delete',
  'item.placeholder': 'Write in markdown. Type [[ to link another item, # for tags.',
  'item.emptyBody': 'Empty. Press E or click here to write.',
  'item.belongsTo': 'Belongs to',
  'item.noParent': 'Nothing',
  'item.tags': 'Tags',
  'item.addTag': 'Add tag…',
  'item.backlinks': 'Linked mentions',
  'item.noBacklinks': 'No other items link here yet.',
  'item.unlinked': 'Unlinked mentions',
  'item.linkIt': 'Link',
  'item.links': 'Links',
  'item.addLink': 'Add link',
  'item.linkType': 'Link type',
  'item.children': 'Inside this',
  'item.created': 'Created',
  'item.updated': 'Edited',
  'item.file': 'File',
  'item.notFound': 'This item does not exist (it may have been deleted).',
  'item.ghost': 'Not created yet. Click to create it.',
  'item.props.url': 'Link',
  'item.props.email': 'Email',
  'item.props.phone': 'Phone',
  'item.props.location': 'Location',
  'item.props.author': 'Author',
  'item.props.code': 'Course code',
  'item.props.credits': 'Credits',
  'item.inbox': 'In the inbox',
  'item.fileIt': 'File it',

  'link.mention': 'Mentioned in',
  'link.parent': 'Inside this',
  'link.related': 'Related',
  'link.create': 'Create “{title}”',
  'link.search': 'Search items…',

  'today.inbox': 'Inbox',
  'today.inboxCount': '{n} to process',
  'today.inboxEmpty': 'Inbox is empty',
  'today.recent': 'Recently edited',
  'today.journal': 'Journal',

  'settings.language': 'Language',
  'settings.auto': 'Automatic',
  'settings.theme': 'Theme',
  'settings.system': 'System',
  'settings.light': 'Light',
  'settings.dark': 'Dark',
  'settings.shortcuts': 'Keyboard shortcuts',
  'settings.data': 'Your data',
  'settings.dataText': 'Everything is stored on this computer: a SQLite database and one markdown file per item in the vault folder. Back up with npm run backup.',
  'settings.version': 'Version',

  'trash.empty': 'The trash is empty.',
  'trash.restore': 'Restore',
  'trash.purge': 'Delete forever',
  'trash.deletedAt': 'Deleted {when}',

  'common.cancel': 'Cancel',
  'common.close': 'Close',
  'common.remove': 'Remove',
  'common.restored': 'Restored',
  'common.none': 'None',

  'shortcuts.title': 'Keyboard shortcuts',
  'shortcuts.capture': 'Quick capture',
  'shortcuts.new': 'New note',
  'shortcuts.goto': 'Go to Today / Inbox / Notes / Settings',
  'shortcuts.help': 'This help',
  'shortcuts.edit': 'Edit the open item',
  'shortcuts.leave': 'Stop editing, close dialogs',
  'shortcuts.move': 'Move in lists',
  'shortcuts.link': 'Link another item while writing',
} as const;

export type MessageKey = keyof typeof en;

const fi: Record<MessageKey, string> = {
  'app.name': 'Second Brain',
  'nav.today': 'Tänään',
  'nav.inbox': 'Saapuneet',
  'nav.notes': 'Muistiinpanot',
  'nav.tasks': 'Tehtävät',
  'nav.calendar': 'Kalenteri',
  'nav.projects': 'Projektit',
  'nav.study': 'Opinnot',
  'nav.review': 'Viikkokatsaus',
  'nav.graph': 'Verkko',
  'nav.search': 'Haku',
  'nav.settings': 'Asetukset',
  'nav.trash': 'Roskakori',
  'nav.tags': 'Tunnisteet',
  'nav.capture': 'Pikakirjaus',
  'nav.newNote': 'Uusi muistiinpano',
  'offline': 'Palvelimeen ei saada yhteyttä',

  'capture.title': 'Pikakirjaus',
  'capture.placeholder': 'Mitä mielessä? Ensimmäinen rivi on otsikko; #tunnisteet toimivat.',
  'capture.hint': 'Enter tallentaa · Shift+Enter uusi rivi · Esc sulkee',
  'capture.saved': 'Tallennettu saapuneisiin',
  'capture.savedShort': 'Tallennettu ✓',
  'capture.windowHint': 'Kirjaukset menevät saapuneisiin. Esc sulkee ikkunan.',

  'inbox.subtitle': '{n} käsittelemättä',
  'inbox.empty': 'Kaikki käsitelty. Paina C missä tahansa kirjataksesi ajatuksen.',
  'inbox.file': 'Arkistoi muistiinpanoksi',
  'inbox.task': 'Tee tehtävä',
  'inbox.help': 'J/K liiku · Enter avaa · T tehtäväksi · F arkistoi · Del poista',
  'inbox.filed': '“{title}” arkistoitu',
  'inbox.madeTask': '“{title}” on nyt tehtävä',

  'notes.filter': 'Suodata otsikolla…',
  'notes.empty': 'Täällä ei ole vielä mitään. Paina N luodaksesi muistiinpanon.',
  'notes.all': 'Kaikki',
  'notes.count': '{n} kohdetta',

  'item.untitled': 'Nimetön',
  'item.edit': 'Muokkaa',
  'item.done': 'Valmis',
  'item.delete': 'Poista',
  'item.placeholder': 'Kirjoita markdownia. [[ linkittää toiseen kohteeseen, # lisää tunnisteen.',
  'item.emptyBody': 'Tyhjä. Paina E tai napsauta kirjoittaaksesi.',
  'item.belongsTo': 'Kuuluu',
  'item.noParent': 'Ei mihinkään',
  'item.tags': 'Tunnisteet',
  'item.addTag': 'Lisää tunniste…',
  'item.backlinks': 'Linkitetyt maininnat',
  'item.noBacklinks': 'Mikään muu kohde ei vielä linkitä tänne.',
  'item.unlinked': 'Linkittämättömät maininnat',
  'item.linkIt': 'Linkitä',
  'item.links': 'Linkit',
  'item.addLink': 'Lisää linkki',
  'item.linkType': 'Linkin tyyppi',
  'item.children': 'Sisältää',
  'item.created': 'Luotu',
  'item.updated': 'Muokattu',
  'item.file': 'Tiedosto',
  'item.notFound': 'Tätä kohdetta ei ole (se on ehkä poistettu).',
  'item.ghost': 'Ei vielä luotu. Napsauta luodaksesi.',
  'item.props.url': 'Linkki',
  'item.props.email': 'Sähköposti',
  'item.props.phone': 'Puhelin',
  'item.props.location': 'Paikka',
  'item.props.author': 'Tekijä',
  'item.props.code': 'Kurssikoodi',
  'item.props.credits': 'Opintopisteet',
  'item.inbox': 'Saapuneissa',
  'item.fileIt': 'Arkistoi',

  'link.mention': 'Mainittu kohteessa',
  'link.parent': 'Sisältää',
  'link.related': 'Liittyy',
  'link.create': 'Luo “{title}”',
  'link.search': 'Hae kohteita…',

  'today.inbox': 'Saapuneet',
  'today.inboxCount': '{n} käsittelemättä',
  'today.inboxEmpty': 'Saapuneet on tyhjä',
  'today.recent': 'Viimeksi muokatut',
  'today.journal': 'Päiväkirja',

  'settings.language': 'Kieli',
  'settings.auto': 'Automaattinen',
  'settings.theme': 'Teema',
  'settings.system': 'Järjestelmä',
  'settings.light': 'Vaalea',
  'settings.dark': 'Tumma',
  'settings.shortcuts': 'Pikanäppäimet',
  'settings.data': 'Tietosi',
  'settings.dataText': 'Kaikki tallennetaan tälle tietokoneelle: SQLite-tietokantaan ja yhteen markdown-tiedostoon kohdetta kohden vault-kansiossa. Varmuuskopioi komennolla npm run backup.',
  'settings.version': 'Versio',

  'trash.empty': 'Roskakori on tyhjä.',
  'trash.restore': 'Palauta',
  'trash.purge': 'Poista pysyvästi',
  'trash.deletedAt': 'Poistettu {when}',

  'common.cancel': 'Peruuta',
  'common.close': 'Sulje',
  'common.remove': 'Poista',
  'common.restored': 'Palautettu',
  'common.none': 'Ei mitään',

  'shortcuts.title': 'Pikanäppäimet',
  'shortcuts.capture': 'Pikakirjaus',
  'shortcuts.new': 'Uusi muistiinpano',
  'shortcuts.goto': 'Siirry: Tänään / Saapuneet / Muistiinpanot / Asetukset',
  'shortcuts.help': 'Tämä ohje',
  'shortcuts.edit': 'Muokkaa avointa kohdetta',
  'shortcuts.leave': 'Lopeta muokkaus, sulje ikkunat',
  'shortcuts.move': 'Liiku listoissa',
  'shortcuts.link': 'Linkitä toiseen kohteeseen kirjoittaessa',
};

const TYPE_NAMES: Record<Lang, Record<ItemType, [string, string]>> = {
  en: {
    note: ['Note', 'Notes'],
    task: ['Task', 'Tasks'],
    event: ['Event', 'Events'],
    project: ['Project', 'Projects'],
    person: ['Person', 'People'],
    resource: ['Resource', 'Resources'],
    journal: ['Journal', 'Journal'],
    course: ['Course', 'Courses'],
    period: ['Study period', 'Study periods'],
  },
  fi: {
    note: ['Muistiinpano', 'Muistiinpanot'],
    task: ['Tehtävä', 'Tehtävät'],
    event: ['Tapahtuma', 'Tapahtumat'],
    project: ['Projekti', 'Projektit'],
    person: ['Henkilö', 'Henkilöt'],
    resource: ['Lähde', 'Lähteet'],
    journal: ['Päiväkirja', 'Päiväkirja'],
    course: ['Kurssi', 'Kurssit'],
    period: ['Periodi', 'Periodit'],
  },
};

const DICTS: Record<Lang, Record<MessageKey, string>> = { en, fi };

export function resolveLang(setting: unknown): Lang {
  if (setting === 'fi' || setting === 'en') return setting;
  return navigator.language?.toLowerCase().startsWith('fi') ? 'fi' : 'en';
}

export interface I18n {
  lang: Lang;
  t: (key: MessageKey, vars?: Record<string, string | number>) => string;
  typeName: (type: ItemType, plural?: boolean) => string;
}

export function makeI18n(lang: Lang): I18n {
  const dict = DICTS[lang];
  return {
    lang,
    t: (key, vars) => {
      let text: string = dict[key] ?? en[key] ?? key;
      if (vars) for (const [k, v] of Object.entries(vars)) text = text.replaceAll(`{${k}}`, String(v));
      return text;
    },
    typeName: (type, plural = false) => TYPE_NAMES[lang][type][plural ? 1 : 0],
  };
}

let cached: I18n | null = null;

export function useI18n(): I18n {
  const store = useStore();
  const lang = resolveLang(store.settings.language);
  if (!cached || cached.lang !== lang) {
    cached = makeI18n(lang);
    storeText.deleted = (title) => (lang === 'fi' ? `Poistettu “${title}”` : `Deleted “${title}”`);
    storeText.undo = lang === 'fi' ? 'Kumoa' : 'Undo';
    storeText.offline =
      lang === 'fi'
        ? 'Second Brain -palvelimeen ei saada yhteyttä. Muutokset epäonnistuvat, kunnes se on taas käynnissä.'
        : 'Cannot reach the Second Brain server. Changes will fail until it is running again.';
    document.documentElement.lang = lang;
  }
  return cached;
}
