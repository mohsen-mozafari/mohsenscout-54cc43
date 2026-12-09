export type Desk = 'space' | 'youtube';
export type Source = {
  name: string;
  site: string;
  feed?: string;
  official: boolean;
  relevance?: boolean;
};
const channel = (id: string) => `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
export const sources: Record<Desk, Source[]> = {
  space: [
    {
      name: 'NASA',
      site: 'https://www.nasa.gov/',
      feed: 'https://www.nasa.gov/news-release/feed/',
      official: true,
    },
    {
      name: 'NASA — All News',
      site: 'https://www.nasa.gov/news/all-news/',
      feed: 'https://www.nasa.gov/feed/',
      official: true,
    },
    {
      name: 'NASA Image of the Day',
      site: 'https://www.nasa.gov/image-of-the-day/',
      feed: 'https://www.nasa.gov/feeds/iotd-feed/',
      official: true,
    },
    {
      name: 'NASA JPL',
      site: 'https://www.jpl.nasa.gov/news/',
      feed: 'https://www.jpl.nasa.gov/feeds/news/',
      official: true,
    },
    {
      name: 'ESA',
      site: 'https://www.esa.int/',
      feed: 'https://www.esa.int/rssfeed/Our_Activities',
      official: true,
    },
    {
      name: 'ESA Science',
      site: 'https://www.esa.int/Science_Exploration/Space_Science',
      feed: 'https://www.esa.int/rssfeed/Space_Science',
      official: true,
    },
    {
      name: 'ESA Top News',
      site: 'https://www.esa.int/Newsroom',
      feed: 'https://www.esa.int/rssfeed/TopNews',
      official: true,
    },
    { name: 'NASA CNEOS', site: 'https://cneos.jpl.nasa.gov/news/', official: true },
    {
      name: 'Space.com',
      site: 'https://www.space.com/',
      feed: 'https://www.space.com/feeds/all',
      official: false,
    },
    {
      name: 'Phys.org — Space',
      site: 'https://phys.org/space-news/',
      feed: 'https://phys.org/rss-feed/space-news/',
      official: false,
    },
    {
      name: 'Universe Today',
      site: 'https://www.universetoday.com/',
      feed: 'https://www.universetoday.com/feed',
      official: false,
    },
    {
      name: 'Sky & Telescope',
      site: 'https://skyandtelescope.org/',
      feed: 'https://skyandtelescope.org/feed/',
      official: false,
    },
    {
      name: 'ScienceDaily — Space & Time',
      site: 'https://www.sciencedaily.com/news/space_time/',
      feed: 'https://www.sciencedaily.com/rss/space_time.xml',
      official: false,
    },
    {
      name: 'Nature — Astronomy',
      site: 'https://www.nature.com/subjects/astronomy',
      feed: 'https://www.nature.com/subjects/astronomy.rss',
      official: false,
    },
    {
      name: 'Spaceflight Now',
      site: 'https://spaceflightnow.com/',
      feed: 'https://spaceflightnow.com/feed/',
      official: false,
    },
    {
      name: 'SpaceNews',
      site: 'https://spacenews.com/',
      feed: 'https://spacenews.com/feed/',
      official: false,
    },
    {
      name: 'NASASpaceFlight',
      site: 'https://www.nasaspaceflight.com/',
      feed: 'https://www.nasaspaceflight.com/feed/',
      official: false,
    },
    {
      name: 'Ars Technica — Space',
      site: 'https://arstechnica.com/space/',
      feed: 'https://arstechnica.com/space/feed/',
      official: false,
    },
    {
      name: 'Astronomy Magazine',
      site: 'https://www.astronomy.com/',
      feed: 'https://www.astronomy.com/feed/',
      official: false,
    },
    {
      name: 'EarthSky',
      site: 'https://earthsky.org/',
      feed: 'https://earthsky.org/feed/',
      official: false,
    },
    {
      name: 'SpacePolicyOnline',
      site: 'https://spacepolicyonline.com/',
      feed: 'https://spacepolicyonline.com/feed/',
      official: false,
    },
    {
      name: 'European Spaceflight',
      site: 'https://europeanspaceflight.com/',
      feed: 'https://europeanspaceflight.com/feed/',
      official: false,
    },
    {
      name: 'SpaceRef',
      site: 'https://spaceref.com/',
      feed: 'https://spaceref.com/feed/',
      official: false,
    },
    {
      name: 'Everyday Astronaut',
      site: 'https://everydayastronaut.com/',
      feed: 'https://everydayastronaut.com/feed/',
      official: false,
    },
  ],
  youtube: [
    {
      name: 'YouTube Official Blog',
      site: 'https://blog.youtube/',
      feed: 'https://blog.youtube/rss/',
      official: true,
    },
    {
      name: 'Google — YouTube',
      site: 'https://blog.google/products/youtube/',
      feed: 'https://blog.google/products/youtube/rss/',
      official: true,
    },
    {
      name: 'Creator Insider',
      site: 'https://www.youtube.com/@CreatorInsider',
      feed: channel('UC_0CVCfC_3iuHqmyClu59Uw'),
      official: true,
    },
    {
      name: 'YouTube Creators',
      site: 'https://www.youtube.com/@YouTubeCreators',
      feed: channel('UCkRfArvrzheW2E7b6SVT7vQ'),
      official: true,
    },
    {
      name: 'YouTube Official Channel',
      site: 'https://www.youtube.com/@YouTube',
      feed: channel('UCBR8-60-B28hp2BmDPdntcQ'),
      official: true,
    },
    {
      name: 'YouTube Policy Updates',
      site: 'https://support.google.com/youtube/answer/10008196',
      official: true,
    },
    {
      name: 'YouTube Help and Support',
      site: 'https://support.google.com/youtube/',
      official: true,
    },
    {
      name: 'YouTube Creator Resources',
      site: 'https://www.youtube.com/creators/',
      official: true,
    },
    {
      name: 'Tubefilter',
      site: 'https://www.tubefilter.com/',
      feed: 'https://www.tubefilter.com/feed/',
      official: false,
      relevance: true,
    },
    {
      name: 'Social Media Today',
      site: 'https://www.socialmediatoday.com/',
      feed: 'https://www.socialmediatoday.com/feeds/news/',
      official: false,
      relevance: true,
    },
    {
      name: 'Search Engine Journal',
      site: 'https://www.searchenginejournal.com/category/social/',
      feed: 'https://www.searchenginejournal.com/category/social/feed/',
      official: false,
      relevance: true,
    },
    {
      name: 'TechCrunch',
      site: 'https://techcrunch.com/tag/youtube/',
      feed: 'https://techcrunch.com/tag/youtube/feed/',
      official: false,
    },
    {
      name: '9to5Google — YouTube',
      site: 'https://9to5google.com/guides/youtube/',
      feed: 'https://9to5google.com/guides/youtube/feed/',
      official: false,
    },
    {
      name: 'The Verge — YouTube',
      site: 'https://www.theverge.com/youtube',
      feed: 'https://www.theverge.com/rss/youtube/index.xml',
      official: false,
    },
    {
      name: 'Android Police — YouTube',
      site: 'https://www.androidpolice.com/tag/youtube/',
      feed: 'https://www.androidpolice.com/feed/tag/youtube/',
      official: false,
    },
    {
      name: 'Dexerto — YouTube',
      site: 'https://www.dexerto.com/youtube/',
      feed: 'https://www.dexerto.com/youtube/feed/',
      official: false,
    },
    {
      name: 'Social Media Examiner',
      site: 'https://www.socialmediaexaminer.com/',
      feed: 'https://www.socialmediaexaminer.com/feed/',
      official: false,
      relevance: true,
    },
    {
      name: 'Engadget',
      site: 'https://www.engadget.com/',
      feed: 'https://www.engadget.com/rss.xml',
      official: false,
      relevance: true,
    },
    {
      name: 'Mashable',
      site: 'https://mashable.com/',
      feed: 'https://mashable.com/feeds/rss/all',
      official: false,
      relevance: true,
    },
    {
      name: 'TubeBuddy Blog',
      site: 'https://www.tubebuddy.com/blog/',
      feed: 'https://www.tubebuddy.com/blog/feed/',
      official: false,
    },
    {
      name: 'vidIQ Blog',
      site: 'https://vidiq.com/blog/',
      feed: 'https://vidiq.com/blog/rss.xml',
      official: false,
    },
  ],
};
export const topics: Readonly<Record<string, RegExp | undefined>> = {
  'Policy changes': /policy|policies/i,
  Monetization: /monetiz/i,
  'Partner Program': /partner program/i,
  Shorts: /\bshorts\b/i,
  'Copyright and Content ID': /copyright|content id/i,
  'Community Guidelines': /community guidelines/i,
  'Creator Studio': /(?:youtube|creator) studio/i,
  'New features': /feature|rolls out/i,
  'Algorithm and discovery': /algorithm|recommendation|discovery/i,
  'AI tools': /\bai\b|artificial intelligence/i,
  'Live streaming': /live stream|livestream/i,
  'Creator economy': /creator economy/i,
  Advertisements: /advertis|\bads\b/i,
  'Platform announcements': /announc/i,
  'Channel management': /channel management|channel settings/i,
};

export const spaceTopics: Readonly<Record<string, RegExp | undefined>> = {
  'Telescopes & JWST': /\b(?:jwst|james webb|hubble|chandra|euclid|telescope|observatory|roman space)\b/i,
  'Launches & Rockets': /\b(?:launch|starship|falcon 9|falcon heavy|sls|artemis|vulcan|ariane|new glenn|rocket|booster|liftoff)\b/i,
  'Mars & Moon': /\b(?:mars|lunar|moon|perseverance|curiosity|ingenuity|artemis|chandrayaan|chang'e|martian)\b/i,
  Exoplanets: /\b(?:exoplanet|habitable|super-earth|hot jupiter|biosignature|kepler|tess|proxima)\b/i,
  'Black Holes & Cosmology': /\b(?:black hole|dark matter|dark energy|cosmology|big bang|quasar|pulsar|neutron star|gravitational wave|supernova|galaxy|galaxies)\b/i,
  'Solar & Asteroids': /\b(?:solar flare|sunspot|coronal mass|geomagnetic|aurora|asteroid|comet|meteor|neowise|apophis|bennu|psyche)\b/i,
  'ISS & Astronauts': /\b(?:iss|space station|astronaut|cosmonaut|spacewalk|eva|crew dragon|starliner|tiangong)\b/i,
  'Deep Space Missions': /\b(?:voyager|juno|europa clipper|cassini|new horizons|osiris|bepicolombo|juice|parker solar|probe|spacecraft|orbiter)\b/i,
};
