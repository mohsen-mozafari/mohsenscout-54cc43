export type Desk = 'space' | 'youtube';
export type Source = {
  name: string;
  site: string;
  feed?: string;
  fallbackFeeds?: string[];
  official: boolean;
  relevance?: boolean;
};
const channel = (id: string) => `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`;
const uploads = (id: string) =>
  id.startsWith('UC')
    ? `https://www.youtube.com/feeds/videos.xml?playlist_id=UU${id.slice(2)}`
    : channel(id);
export const sources: Record<Desk, Source[]> = {
  space: [
    {
      name: 'NASA',
      site: 'https://www.nasa.gov/',
      feed: 'https://www.nasa.gov/news-release/feed/',
      fallbackFeeds: [
        'https://www.nasa.gov/rss/dyn/breaking_news.rss',
        'https://www.nasa.gov/wp-json/wp/v2/news-release?per_page=15&_embed=wp:featuredmedia',
        'https://www.nasa.gov/feed/',
        'https://news.google.com/rss/search?q=site:nasa.gov/news-release&hl=en-US&gl=US&ceid=US:en',
      ],
      official: true,
    },
    {
      name: 'NASA — All News',
      site: 'https://www.nasa.gov/news/all-news/',
      feed: 'https://www.nasa.gov/feed/',
      fallbackFeeds: [
        'https://www.nasa.gov/wp-json/wp/v2/posts?per_page=15&_embed=wp:featuredmedia',
        'https://www.nasa.gov/news-release/feed/',
        'https://news.google.com/rss/search?q=site:nasa.gov&hl=en-US&gl=US&ceid=US:en',
      ],
      official: true,
    },
    {
      name: 'NASA Image of the Day',
      site: 'https://www.nasa.gov/image-of-the-day/',
      feed: 'https://www.nasa.gov/feeds/iotd-feed/',
      fallbackFeeds: [
        'https://www.nasa.gov/rss/dyn/lg_image_of_the_day.rss',
        'https://www.nasa.gov/wp-json/wp/v2/image-of-the-day?per_page=12&_embed=wp:featuredmedia',
        'https://news.google.com/rss/search?q=site:nasa.gov/image-of-the-day&hl=en-US&gl=US&ceid=US:en',
      ],
      official: true,
    },
    {
      name: 'NASA JPL',
      site: 'https://www.jpl.nasa.gov/news/',
      feed: 'https://www.jpl.nasa.gov/feeds/news/',
      fallbackFeeds: [
        'https://www.jpl.nasa.gov/feeds/news',
        'https://www.nasa.gov/centers-and-facilities/jpl/feed/',
        'https://news.google.com/rss/search?q=site:jpl.nasa.gov&hl=en-US&gl=US&ceid=US:en',
      ],
      official: true,
    },
    {
      name: 'ESA',
      site: 'https://www.esa.int/',
      feed: 'https://www.esa.int/rssfeed/TopNews',
      fallbackFeeds: ['https://www.esa.int/rssfeed/Our_Activities'],
      official: true,
    },
    {
      name: 'ESA Science',
      site: 'https://www.esa.int/Science_Exploration/Space_Science',
      feed: 'https://www.esa.int/rssfeed/Our_Activities/Space_Science',
      fallbackFeeds: [
        'https://www.esa.int/rssfeed/Space_Science',
        'https://www.esa.int/rssfeed/TopNews',
      ],
      official: true,
    },
    {
      name: 'ESA Top News',
      site: 'https://www.esa.int/Newsroom',
      feed: 'https://www.esa.int/rssfeed/TopNews',
      fallbackFeeds: ['https://www.esa.int/rssfeed/Our_Activities'],
      official: true,
    },
    { name: 'NASA CNEOS', site: 'https://cneos.jpl.nasa.gov/news/', official: true },
    {
      name: 'Space.com',
      site: 'https://www.space.com/',
      feed: 'https://www.space.com/feeds/all',
      fallbackFeeds: ['https://www.space.com/feeds.xml'],
      official: false,
    },
    {
      name: 'Phys.org — Space',
      site: 'https://phys.org/space-news/',
      feed: 'https://phys.org/rss-feed/space-news/',
      fallbackFeeds: ['https://phys.org/rss-feed/breaking/space-news/'],
      official: false,
    },
    {
      name: 'Universe Today',
      site: 'https://www.universetoday.com/',
      feed: 'https://www.universetoday.com/feed/',
      fallbackFeeds: ['https://www.universetoday.com/wp-json/wp/v2/posts?per_page=15&_embed=1'],
      official: false,
    },
    {
      name: 'Sky & Telescope',
      site: 'https://www.skyandtelescope.com/astronomy-news/',
      feed: 'https://www.skyandtelescope.com/astronomy-news/feed/',
      fallbackFeeds: ['https://www.skyandtelescope.com/wp-json/wp/v2/posts?per_page=15&_embed=1'],
      official: false,
    },
    {
      name: 'ScienceDaily — Space & Time',
      site: 'https://www.sciencedaily.com/news/space_time/',
      feed: 'https://www.sciencedaily.com/rss/space_time.xml',
      fallbackFeeds: ['https://www.sciencedaily.com/rss/space_time/astronomy.xml'],
      official: false,
    },
    {
      name: 'Nature — Astronomy',
      site: 'https://www.nature.com/natastron/',
      feed: 'https://www.nature.com/natastron.rss',
      fallbackFeeds: [
        'http://feeds.nature.com/natastron/rss/current',
        'https://news.google.com/rss/search?q=site:nature.com/natastron&hl=en-US&gl=US&ceid=US:en',
      ],
      official: false,
    },
    {
      name: 'Spaceflight Now',
      site: 'https://spaceflightnow.com/',
      feed: 'https://spaceflightnow.com/feed/',
      fallbackFeeds: ['https://spaceflightnow.com/wp-json/wp/v2/posts?per_page=15&_embed=1'],
      official: false,
    },
    {
      name: 'SpaceNews',
      site: 'https://spacenews.com/',
      feed: 'https://spacenews.com/feed/',
      fallbackFeeds: ['https://spacenews.com/wp-json/wp/v2/posts?per_page=15&_embed=1'],
      official: false,
    },
    {
      name: 'NASASpaceFlight',
      site: 'https://www.nasaspaceflight.com/',
      feed: 'https://www.nasaspaceflight.com/feed/',
      fallbackFeeds: [
        'https://www.nasaspaceflight.com/wp-json/wp/v2/posts?per_page=15&_embed=1',
        'https://news.google.com/rss/search?q=site:nasaspaceflight.com&hl=en-US&gl=US&ceid=US:en',
      ],
      official: false,
    },
    {
      name: 'Ars Technica — Space',
      site: 'https://arstechnica.com/space/',
      feed: 'https://arstechnica.com/space/feed/',
      fallbackFeeds: ['https://feeds.arstechnica.com/arstechnica/science'],
      official: false,
    },
    {
      name: 'Astronomy Magazine',
      site: 'https://www.astronomy.com/',
      feed: 'https://www.astronomy.com/feed/',
      fallbackFeeds: ['https://www.astronomy.com/wp-json/wp/v2/posts?per_page=15&_embed=1'],
      official: false,
    },
    {
      name: 'EarthSky',
      site: 'https://earthsky.org/',
      feed: 'https://earthsky.org/feed/',
      fallbackFeeds: ['https://earthsky.org/wp-json/wp/v2/posts?per_page=15&_embed=1'],
      official: false,
    },
    {
      name: 'SpacePolicyOnline',
      site: 'https://spacepolicyonline.com/',
      feed: 'https://spacepolicyonline.com/feed/',
      fallbackFeeds: [
        'https://spacepolicyonline.com/wp-json/wp/v2/posts?per_page=15&_embed=1',
        'https://news.google.com/rss/search?q=site:spacepolicyonline.com&hl=en-US&gl=US&ceid=US:en',
      ],
      official: false,
    },
    {
      name: 'European Spaceflight',
      site: 'https://europeanspaceflight.com/',
      feed: 'https://europeanspaceflight.com/feed/',
      fallbackFeeds: [
        'https://europeanspaceflight.com/wp-json/wp/v2/posts?per_page=15&_embed=1',
        'https://news.google.com/rss/search?q=site:europeanspaceflight.com&hl=en-US&gl=US&ceid=US:en',
      ],
      official: false,
    },
    {
      name: 'SpaceRef',
      site: 'https://spaceref.com/',
      // The former space-news feed has been retired. Keep this identity so existing cached stories and project references remain readable.
      official: false,
    },
    {
      name: 'Everyday Astronaut',
      site: 'https://everydayastronaut.com/',
      feed: 'https://everydayastronaut.com/feed/',
      fallbackFeeds: ['https://everydayastronaut.com/wp-json/wp/v2/posts?per_page=15&_embed=1'],
      official: false,
    },
  ],
  youtube: [
    {
      name: 'YouTube Official Blog',
      site: 'https://blog.youtube/',
      feed: 'https://blog.youtube/rss/',
      fallbackFeeds: [
        'https://blog.google/products-and-platforms/products/youtube/rss/',
        'https://news.google.com/rss/search?q=site:blog.youtube+OR+site:blog.google/products-and-platforms/products/youtube&hl=en-US&gl=US&ceid=US:en',
      ],
      official: true,
    },
    {
      name: 'Google — YouTube',
      site: 'https://blog.google/products-and-platforms/products/youtube/',
      feed: 'https://blog.google/products-and-platforms/products/youtube/rss/',
      fallbackFeeds: [
        'https://blog.youtube/rss/',
        'https://news.google.com/rss/search?q=site:blog.youtube+OR+site:blog.google/products-and-platforms/products/youtube&hl=en-US&gl=US&ceid=US:en',
      ],
      official: true,
    },
    {
      name: 'Creator Insider',
      site: 'https://www.youtube.com/@CreatorInsider',
      feed: uploads('UC_0CVCfC_3iuHqmyClu59Uw'),
      fallbackFeeds: [
        channel('UC_0CVCfC_3iuHqmyClu59Uw'),
        'https://blog.youtube/rss/',
        'https://blog.google/products-and-platforms/products/youtube/rss/',
      ],
      official: true,
    },
    {
      name: 'YouTube Creators',
      site: 'https://www.youtube.com/@YouTubeCreators',
      feed: uploads('UCkRfArvrzheW2E7b6SVT7vQ'),
      fallbackFeeds: [
        channel('UCkRfArvrzheW2E7b6SVT7vQ'),
        'https://blog.youtube/rss/',
        'https://blog.google/products-and-platforms/products/youtube/rss/',
      ],
      official: true,
    },
    {
      name: 'YouTube Official Channel',
      site: 'https://www.youtube.com/@YouTube',
      feed: uploads('UCBR8-60-B28hp2BmDPdntcQ'),
      fallbackFeeds: [
        channel('UCBR8-60-B28hp2BmDPdntcQ'),
        'https://blog.youtube/rss/',
        'https://blog.google/products-and-platforms/products/youtube/rss/',
      ],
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
      fallbackFeeds: ['https://www.tubefilter.com/wp-json/wp/v2/posts?per_page=15&_embed=1'],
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
      fallbackFeeds: [
        'https://www.searchenginejournal.com/feed/',
        'https://www.searchenginejournal.com/wp-json/wp/v2/posts?per_page=15&_embed=1',
      ],
      official: false,
      relevance: true,
    },
    {
      name: 'TechCrunch',
      site: 'https://techcrunch.com/tag/youtube/',
      feed: 'https://techcrunch.com/tag/youtube/feed/',
      fallbackFeeds: [
        'https://techcrunch.com/wp-json/wp/v2/posts?search=youtube&per_page=15&_embed=1',
      ],
      official: false,
    },
    {
      name: '9to5Google — YouTube',
      site: 'https://9to5google.com/guides/youtube/',
      feed: 'https://9to5google.com/guides/youtube/feed/',
      fallbackFeeds: [
        'https://9to5google.com/feed/',
        'https://9to5google.com/wp-json/wp/v2/posts?search=youtube&per_page=15&_embed=1',
      ],
      official: false,
      relevance: true,
    },
    {
      name: 'The Verge — YouTube',
      site: 'https://www.theverge.com/youtube',
      feed: 'https://www.theverge.com/rss/index.xml',
      fallbackFeeds: ['https://www.theverge.com/rss/youtube/index.xml'],
      official: false,
      relevance: true,
    },
    {
      name: 'Android Police — YouTube',
      site: 'https://www.androidpolice.com/tag/youtube/',
      feed: 'https://www.androidpolice.com/feed/tag/youtube/',
      fallbackFeeds: ['https://www.androidpolice.com/feed/'],
      official: false,
      relevance: true,
    },
    {
      name: 'Dexerto — YouTube',
      site: 'https://www.dexerto.com/youtube/',
      feed: 'https://www.dexerto.com/youtube/feed/',
      fallbackFeeds: ['https://www.dexerto.com/feed/'],
      official: false,
      relevance: true,
    },
    {
      name: 'Social Media Examiner',
      site: 'https://www.socialmediaexaminer.com/',
      feed: 'https://www.socialmediaexaminer.com/feed/',
      fallbackFeeds: [
        'https://www.socialmediaexaminer.com/wp-json/wp/v2/posts?per_page=15&_embed=1',
      ],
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
      fallbackFeeds: [
        'https://www.tubebuddy.com/feed/',
        'https://www.tubebuddy.com/wp-json/wp/v2/posts?per_page=15&_embed=1',
      ],
      official: false,
    },
    {
      name: 'vidIQ Blog',
      site: 'https://vidiq.com/blog/',
      feed: 'https://vidiq.com/blog/rss.xml',
      fallbackFeeds: ['https://vidiq.com/blog/feed/', 'https://vidiq.com/rss.xml'],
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
  'Telescopes & JWST':
    /\b(?:jwst|james webb|hubble|chandra|euclid|telescope|observatory|roman space)\b/i,
  'Launches & Rockets':
    /\b(?:launch|starship|falcon 9|falcon heavy|sls|artemis|vulcan|ariane|new glenn|rocket|booster|liftoff)\b/i,
  'Mars & Moon':
    /\b(?:mars|lunar|moon|perseverance|curiosity|ingenuity|artemis|chandrayaan|chang'e|martian)\b/i,
  Exoplanets:
    /\b(?:exoplanet|habitable|super-earth|hot jupiter|biosignature|kepler|tess|proxima)\b/i,
  'Black Holes & Cosmology':
    /\b(?:black hole|dark matter|dark energy|cosmology|big bang|quasar|pulsar|neutron star|gravitational wave|supernova|galaxy|galaxies)\b/i,
  'Solar & Asteroids':
    /\b(?:solar flare|sunspot|coronal mass|geomagnetic|aurora|asteroid|comet|meteor|neowise|apophis|bennu|psyche)\b/i,
  'ISS & Astronauts':
    /\b(?:iss|space station|astronaut|cosmonaut|spacewalk|eva|crew dragon|starliner|tiangong)\b/i,
  'Deep Space Missions':
    /\b(?:voyager|juno|europa clipper|cassini|new horizons|osiris|bepicolombo|juice|parker solar|probe|spacecraft|orbiter)\b/i,
};
