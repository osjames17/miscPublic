// Categories for the Puffer game.
//
// Three kinds:
//   list  a built-in list of answers. With "only count answers on the list" on,
//         anything not on it is ignored, so mishearing only costs time.
//   api   a list fetched from a free public API when picked, kept for 7 days.
//         `items` is the built-in fallback (and is merged in) if the fetch fails.
//   free  no list: any answer counts, only repeats and running out of time are out.
//
// An item is a name, or [name, ...other ways of saying it]. Spelling and case
// don't matter much: answers are compared lower-case, without accents or
// punctuation, and plurals count as the same word.
//
// To add a category, add an entry below. Custom categories typed on the phone
// are "free" for now (a later version can ask an LLM to make a list).

(() => {
  const CAR_BRANDS = [
    'Toyota', 'Honda', 'Ford', ['Chevrolet', 'chevy', 'chevrolet'], 'Nissan', 'Hyundai', 'Kia',
    'Mazda', 'Subaru', 'Mitsubishi', 'Suzuki', 'Lexus', 'Infiniti', 'Acura',
    ['Volkswagen', 'vw', 'volkswagon', 'v dub'], 'Audi', ['BMW', 'beamer', 'bimmer'],
    ['Mercedes-Benz', 'mercedes', 'benz', 'merc'], 'Porsche', 'Ferrari', ['Lamborghini', 'lambo'],
    'Maserati', ['Alfa Romeo', 'alfa'], 'Fiat', 'Abarth', 'Lancia', 'Jeep', 'Dodge', 'Chrysler',
    'Ram', 'Cadillac', 'Buick', 'GMC', 'Lincoln', 'Tesla', 'Rivian', 'Lucid', 'Volvo', 'Polestar',
    'Saab', ['Jaguar', 'jag'], 'Land Rover', 'Range Rover', 'Mini', ['Rolls-Royce', 'rolls'],
    'Bentley', 'Aston Martin', 'McLaren', 'Lotus', 'Bugatti', 'Peugeot', 'Renault', 'Citroen',
    'Opel', 'Vauxhall', 'Skoda', 'Seat', 'Cupra', 'Dacia', 'Holden', 'Isuzu', 'Daihatsu', 'BYD',
    'Geely', 'Great Wall', 'Haval', 'Chery', 'MG', 'Lada', 'Tata', 'Mahindra', 'Proton', 'Perodua',
    'Genesis', 'Smart', 'Koenigsegg', 'Pagani', 'Hummer', 'Pontiac', 'Saturn', 'Oldsmobile',
    'Plymouth', 'Datsun', 'DeLorean', 'Alpine', 'DS', 'Maybach', 'Scion', 'Mercury', 'Lynk & Co',
    ['SsangYong', 'kgm'], 'Ineos', 'Morgan', 'TVR', 'Rimac', 'Zeekr', 'Nio', 'Xpeng', 'Hongqi',
    'HSV', 'FPV',
  ];

  const COUNTRIES = [
    'Afghanistan', 'Albania', 'Algeria', 'Andorra', 'Angola', 'Antigua and Barbuda', 'Argentina',
    'Armenia', ['Australia', 'straya'], 'Austria', 'Azerbaijan', 'Bahamas', 'Bahrain', 'Bangladesh',
    'Barbados', 'Belarus', 'Belgium', 'Belize', 'Benin', 'Bhutan', 'Bolivia',
    ['Bosnia and Herzegovina', 'bosnia'], 'Botswana', 'Brazil', 'Brunei', 'Bulgaria', 'Burkina Faso',
    'Burundi', ['Cabo Verde', 'cape verde'], 'Cambodia', 'Cameroon', 'Canada',
    'Central African Republic', 'Chad', 'Chile', 'China', 'Colombia', 'Comoros',
    ['Democratic Republic of the Congo', 'dr congo', 'drc', 'the drc'],
    ['Republic of the Congo', 'congo'], 'Costa Rica', ['Ivory Coast', 'cote divoire'], 'Croatia',
    'Cuba', 'Cyprus', ['Czechia', 'czech republic'], 'Denmark', 'Djibouti', 'Dominica',
    'Dominican Republic', 'Ecuador', 'Egypt', 'El Salvador', 'Equatorial Guinea', 'Eritrea',
    'Estonia', ['Eswatini', 'swaziland'], 'Ethiopia', 'Fiji', 'Finland', 'France', 'Gabon',
    'Gambia', 'Georgia', 'Germany', 'Ghana', 'Greece', 'Grenada', 'Guatemala', 'Guinea',
    'Guinea-Bissau', 'Guyana', 'Haiti', 'Honduras', 'Hungary', 'Iceland', 'India', 'Indonesia',
    'Iran', 'Iraq', 'Ireland', 'Israel', 'Italy', 'Jamaica', 'Japan', 'Jordan', 'Kazakhstan',
    'Kenya', 'Kiribati', 'Kosovo', 'Kuwait', 'Kyrgyzstan', 'Laos', 'Latvia', 'Lebanon', 'Lesotho',
    'Liberia', 'Libya', 'Liechtenstein', 'Lithuania', 'Luxembourg', 'Madagascar', 'Malawi',
    'Malaysia', 'Maldives', 'Mali', 'Malta', 'Marshall Islands', 'Mauritania', 'Mauritius',
    'Mexico', 'Micronesia', 'Moldova', 'Monaco', 'Mongolia', 'Montenegro', 'Morocco', 'Mozambique',
    ['Myanmar', 'burma'], 'Namibia', 'Nauru', 'Nepal', ['Netherlands', 'holland', 'the netherlands'],
    ['New Zealand', 'nz', 'aotearoa'], 'Nicaragua', 'Niger', 'Nigeria', 'North Korea',
    ['North Macedonia', 'macedonia'], 'Norway', 'Oman', 'Pakistan', 'Palau', 'Palestine', 'Panama',
    'Papua New Guinea', 'Paraguay', 'Peru', 'Philippines', 'Poland', 'Portugal', 'Qatar', 'Romania',
    'Russia', 'Rwanda', 'Saint Kitts and Nevis', 'Saint Lucia', 'Saint Vincent and the Grenadines',
    'Samoa', 'San Marino', 'Sao Tome and Principe', 'Saudi Arabia', 'Senegal', 'Serbia',
    'Seychelles', 'Sierra Leone', 'Singapore', 'Slovakia', 'Slovenia', 'Solomon Islands', 'Somalia',
    'South Africa', ['South Korea', 'korea'], 'South Sudan', 'Spain', 'Sri Lanka', 'Sudan',
    'Suriname', 'Sweden', 'Switzerland', 'Syria', 'Taiwan', 'Tajikistan', 'Tanzania', 'Thailand',
    ['Timor-Leste', 'east timor'], 'Togo', 'Tonga', 'Trinidad and Tobago', 'Tunisia',
    ['Turkey', 'turkiye'], 'Turkmenistan', 'Tuvalu', 'Uganda', 'Ukraine',
    ['United Arab Emirates', 'uae', 'emirates'], ['United Kingdom', 'uk', 'britain', 'great britain'],
    'England', 'Scotland', 'Wales', 'Northern Ireland',
    ['United States', 'usa', 'america', 'united states of america', 'the states'], 'Uruguay',
    'Uzbekistan', 'Vanuatu', ['Vatican City', 'vatican', 'holy see'], 'Venezuela', 'Vietnam',
    'Yemen', 'Zambia', 'Zimbabwe',
  ];

  const FRUITS = [
    'Apple', 'Banana', 'Orange', 'Mango', 'Pear', 'Peach', 'Plum', 'Cherry', 'Grape', 'Strawberry',
    'Raspberry', 'Blueberry', 'Blackberry', 'Cranberry', 'Gooseberry', 'Boysenberry', 'Mulberry',
    'Elderberry', ['Goji berry', 'goji'], ['Acai', 'acai berry'], 'Lemon', 'Lime', 'Grapefruit',
    'Mandarin', 'Tangerine', 'Clementine', ['Kumquat', 'cumquat'], 'Yuzu',
    ['Kiwi', 'kiwifruit', 'kiwi fruit'], 'Pineapple', 'Watermelon', ['Rockmelon', 'cantaloupe'],
    'Honeydew', 'Melon', ['Papaya', 'pawpaw', 'paw paw'], ['Passionfruit', 'passion fruit'],
    'Pomegranate', 'Apricot', 'Nectarine', 'Fig', 'Date', 'Coconut', 'Avocado', 'Tomato',
    ['Lychee', 'litchi'], 'Rambutan', 'Durian', 'Jackfruit', ['Dragon fruit', 'pitaya'], 'Guava',
    'Persimmon', 'Quince', 'Feijoa', ['Starfruit', 'star fruit', 'carambola'], 'Olive', 'Plantain',
    'Tamarind', 'Mangosteen', 'Loquat', 'Longan', ['Nashi', 'nashi pear'], 'Custard apple',
    'Soursop', 'Breadfruit', 'Prickly pear', 'Crab apple', ['Blackcurrant', 'black currant'],
    ['Redcurrant', 'red currant'], 'Currant', 'Cloudberry', 'Huckleberry', 'Salak', 'Sapodilla',
    'Ugli fruit', 'Finger lime', 'Kakadu plum', 'Cherimoya', 'Lingonberry',
  ];

  const COLOURS = [
    'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Pink', 'Brown', 'Black', 'White',
    ['Grey', 'gray'], 'Indigo', 'Violet', 'Cyan', 'Magenta', 'Maroon', ['Navy', 'navy blue'],
    'Teal', 'Turquoise', 'Beige', 'Cream', 'Gold', 'Silver', 'Bronze', 'Copper', 'Lavender', 'Lilac',
    'Mauve', 'Crimson', 'Scarlet', 'Burgundy', 'Olive', 'Lime', 'Mint', 'Emerald', 'Jade',
    'Aqua', 'Azure', 'Cobalt', 'Sapphire', 'Coral', 'Salmon', 'Peach', 'Apricot', 'Amber',
    'Mustard', 'Khaki', 'Tan', 'Ivory', 'Charcoal', 'Ochre', 'Rust', 'Fuchsia', 'Plum', 'Ruby',
    'Cerulean', 'Periwinkle', 'Chartreuse', 'Vermilion', 'Sepia', 'Taupe', 'Champagne',
    'Sky blue', 'Royal blue', 'Baby blue', 'Hot pink', 'Forest green', 'Lemon', 'Cherry',
    'Mahogany', 'Magnolia', 'Off white', 'Eggshell', 'Sand', 'Slate', 'Steel blue', 'Denim',
    'Wine', 'Raspberry', 'Rose', 'Blush', 'Sage', 'Moss', 'Bottle green', 'Neon green', 'Indian red',
  ];

  const SPORTS = [
    ['Football', 'soccer'], 'AFL', ['Rugby', 'rugby union', 'rugby league', 'league', 'union'],
    ['American football', 'nfl', 'gridiron'], 'Cricket', 'Tennis', 'Golf', 'Basketball', 'Netball',
    'Baseball', 'Softball', ['Hockey', 'field hockey'], 'Ice hockey', 'Volleyball',
    'Beach volleyball', 'Badminton', 'Squash', ['Table tennis', 'ping pong'], 'Swimming', 'Diving',
    'Surfing', 'Skateboarding', 'Snowboarding', 'Skiing', 'Cycling', ['Athletics', 'track and field'],
    'Running', 'Boxing', 'Wrestling', 'Judo', 'Karate', 'Taekwondo', ['Jiu jitsu', 'bjj'],
    'Kickboxing', ['MMA', 'mixed martial arts', 'ufc'], 'Sumo', 'Fencing', 'Archery', 'Rowing',
    'Sailing', ['Kayaking', 'canoeing', 'canoe', 'kayak'], 'Water polo', 'Polo', 'Lacrosse',
    'Handball', ['Bowling', 'ten pin bowling', 'tenpin'], ['Lawn bowls', 'bowls'], 'Darts',
    'Snooker', ['Pool', 'billiards'], 'Gymnastics', 'Weightlifting', 'Powerlifting', 'Triathlon',
    'Marathon', ['Formula One', 'f1', 'formula 1', 'motor racing', 'motorsport', 'car racing'],
    'Motocross', 'Horse racing', ['Equestrian', 'showjumping', 'dressage'],
    ['Rock climbing', 'climbing', 'bouldering'], 'Curling', ['Bobsleigh', 'bobsled'], 'Luge',
    ['Ultimate frisbee', 'ultimate', 'frisbee'], 'Dodgeball', 'Pickleball', 'Padel', 'Croquet',
    'Mountain biking', 'BMX', 'Pentathlon', 'Decathlon', 'Water skiing', 'Wakeboarding',
    'Kitesurfing', ['Windsurfing', 'sailboarding'], 'Parkour', 'Cheerleading', 'Figure skating',
    'Speed skating', 'Biathlon', 'Orienteering', 'Bodybuilding', 'Crossfit', 'Touch football',
    'Futsal', 'Hurling', 'Gaelic football', 'Kabaddi', 'Sepak takraw', 'Korfball', 'Rodeo',
    'Bull riding', 'Fishing', 'Jet skiing', 'Paddleboarding', 'Bodyboarding', 'Trampolining',
  ];

  const titleCase = (s) => s.toLowerCase().replace(/(^|[\s-])\S/g, (c) => c.toUpperCase());

  window.PUFFER_CATEGORIES = [
    { id: 'car-brands', name: 'Car brands', kind: 'api', items: CAR_BRANDS,
      source: 'built-in list plus the US NHTSA car makes database',
      async load() {
        const r = await fetch('https://vpic.nhtsa.dot.gov/api/vehicles/GetMakesForVehicleType/car?format=json');
        const j = await r.json();
        return j.Results.map((x) => titleCase(x.MakeName.trim()));
      } },
    { id: 'pokemon', name: 'Pokémon', kind: 'api', items: ['Pikachu', 'Charizard', 'Bulbasaur', 'Squirtle', 'Charmander', 'Eevee', 'Mewtwo', 'Mew', 'Jigglypuff', 'Snorlax', 'Gengar', 'Psyduck', 'Meowth', 'Magikarp', 'Gyarados', 'Lucario', 'Greninja'],
      source: 'PokeAPI (every Pokémon species)',
      async load() {
        const r = await fetch('https://pokeapi.co/api/v2/pokemon-species?limit=2000');
        const j = await r.json();
        return j.results.map((x) => titleCase(x.name.replace(/-/g, ' ')));
      } },
    { id: 'countries', name: 'Countries', kind: 'list', items: COUNTRIES },
    { id: 'fruits', name: 'Fruits', kind: 'list', items: FRUITS },
    { id: 'colours', name: 'Colours', kind: 'list', items: COLOURS },
    { id: 'sports', name: 'Sports', kind: 'list', items: SPORTS },
    { id: 'animals', name: 'Animals', kind: 'free' },
    { id: 'bbq', name: 'Things at a BBQ', kind: 'free' },
    { id: 'kitchen', name: 'Things in a kitchen', kind: 'free' },
    { id: 'jobs', name: 'Jobs', kind: 'free' },
    { id: 'movies', name: 'Movies', kind: 'free' },
    { id: 'famous', name: 'Famous people', kind: 'free' },
    { id: 'pizza', name: 'Pizza toppings', kind: 'free' },
    { id: 'breakfast', name: 'Breakfast foods', kind: 'free' },
    { id: 'yellow', name: 'Things that are yellow', kind: 'free' },
    { id: 'bathroom', name: 'Things in a bathroom', kind: 'free' },
  ];

  const CACHE_MS = 7 * 24 * 3600 * 1000;

  // Resolves to the items for a category: the built-in ones, plus the fetched
  // ones for api categories (cached in this browser for 7 days). Never throws:
  // if the fetch fails, the built-in items are used and `note` says so.
  window.pufferLoadCategory = async (cat) => {
    if (cat.kind !== 'api') return { items: cat.items || [], note: '' };
    const key = 'puffer.category.' + cat.id;
    try {
      const cached = JSON.parse(localStorage.getItem(key));
      if (cached && Date.now() - cached.at < CACHE_MS && cached.items.length) {
        return { items: [...cat.items, ...cached.items], note: `From ${cat.source}.` };
      }
    } catch { /* no usable cache */ }
    try {
      const fetched = await Promise.race([
        cat.load(),
        new Promise((_, no) => setTimeout(() => no(new Error('timed out')), 8000)),
      ]);
      if (!fetched.length) throw new Error('empty list');
      try { localStorage.setItem(key, JSON.stringify({ at: Date.now(), items: fetched })); } catch { /* storage full */ }
      return { items: [...cat.items, ...fetched], note: `From ${cat.source}.` };
    } catch (err) {
      return { items: cat.items, note: `Couldn't fetch the full list (${err.message}), using a short built-in one.` };
    }
  };
})();
