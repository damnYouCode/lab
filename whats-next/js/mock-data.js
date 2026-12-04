/** Built-in sample catalog used when no TMDB key is available (?mock=1). */
import { normalizeProviders } from "./providers.js";

function eps(names) {
  return names.map((name, i) => ({ episode_number: i + 1, name }));
}
function season(n, names, year) {
  const e = Array.isArray(names) ? eps(names) : eps(Array.from({ length: names }, (_, i) => `Episode ${i + 1}`));
  return { season_number: n, episode_count: e.length, name: `Season ${n}`, air_year: year, episodes: e };
}
function tv(p) {
  return {
    media: "tv",
    id: p.id,
    name: p.name,
    year: p.year,
    overview: p.overview,
    poster: null,
    posterColor: p.color,
    genres: p.genres,
    popularity: p.popularity ?? 70,
    providers: normalizeProviders((p.providers || []).map(id => ({ provider_id: id }))),
    seasons: p.seasons,
    seasonCount: (p.seasons || []).filter(s => s.season_number > 0).length,
    episodeCount: (p.seasons || []).reduce((n, s) => n + (s.season_number > 0 ? s.episode_count : 0), 0),
    tmdbStatus: p.ended ? "Ended" : (p.tmdbStatus || "Returning Series"),
    inProduction: p.ended ? false : (p.inProduction !== false),
    ended: p.ended === true
  };
}
function movie(p) {
  return {
    media: "movie",
    isMovie: true,
    id: "movie:" + p.id,
    tmdbId: p.id,
    name: p.name,
    year: p.year,
    runtime: p.runtime || 0,
    overview: p.overview,
    poster: null,
    posterColor: p.color,
    genres: p.genres,
    genreIds: p.genreIds || [],
    popularity: p.popularity ?? 60,
    providers: normalizeProviders((p.providers || []).map(id => ({ provider_id: id }))),
    seasons: [],
    seasonCount: 0,
    episodeCount: 0,
    tmdbStatus: "Released",
    ended: true
  };
}

const NETFLIX = 8, APPLE = 350, HULU = 15, PRIME = 9, DISNEY = 337, MAX = 1899, PEACOCK = 386, PARAMOUNT = 531;

export const MOCK_SHOWS = [
  tv({
    id: 95396, name: "Severance", year: 2022, color: "#3a4a5a", popularity: 96,
    genres: ["Drama", "Mystery", "Sci-Fi"], providers: [APPLE],
    overview: "Mark leads a team whose memories are split between work and home, and begins to uncover the truth about his job.",
    seasons: [
      season(1, ["Good News About Hell", "Half Loop", "In Perpetuity", "The You You Are", "The Grim Barbarity of the Goods Received", "Hide and Seek", "Defiant Jazz", "What's for Dinner?", "The We We Are"], 2022),
      season(2, ["Hello, Ms. Cobel", "Goodbye, Mrs. Selvig", "Who Is Alive?", "Woe's Hollow", "Trojan's Horse", "Attila", "Chikhai Bardo", "Sweet Vitriol", "The After Hours", "Cold Harbor"], 2025)
    ]
  }),
  tv({
    id: 136315, name: "The Bear", year: 2022, color: "#7a2a1a", popularity: 94,
    genres: ["Drama", "Comedy"], providers: [HULU],
    overview: "A young chef from the fine-dining world comes home to Chicago to run his family's sandwich shop.",
    seasons: [
      season(1, ["System", "Hands", "Brigade", "Dogs", "Review", "Ceres", "Review", "Braciole"], 2022),
      season(2, ["Beef", "Pasta", "Sundae", "Honeydew", "Pop", "Fishes", "Forks", "Bolognese", "Omelette", "The Bear"], 2023),
      season(3, ["Tomorrow", "Next", "Doors", "Violet", "Children", "Napkins", "Legacy", "Ice Chips", "Apologies", "Forever"], 2024)
    ]
  }),
  tv({
    id: 95480, name: "Slow Horses", year: 2022, color: "#2c3a2c", popularity: 90,
    genres: ["Drama", "Thriller"], providers: [APPLE],
    overview: "A dysfunctional team of MI5 agents is banished to Slough House, where they try to make a difference anyway.",
    seasons: [
      season(1, 6, 2022), season(2, 6, 2022), season(3, 6, 2023), season(4, ["Head Kidney", "Grave Danger", "Returns", "Hello World", "Four Hours", "A Stranger Comes to Town"], 2024)
    ]
  }),
  tv({
    id: 90282, name: "The Morning Show", year: 2019, color: "#5a4a30", popularity: 80,
    genres: ["Drama"], providers: [APPLE],
    overview: "The people behind a morning news show try to hold the program — and themselves — together after a scandal.",
    seasons: [season(1, 10, 2019), season(2, 10, 2021), season(3, 10, 2023), season(4, 10, 2025)]
  }),
  tv({
    id: 97546, name: "Ted Lasso", ended: true, year: 2020, color: "#1e5a3a", popularity: 88,
    genres: ["Comedy", "Drama"], providers: [APPLE],
    overview: "An American football coach is hired to run a struggling English soccer team, and wins people over anyway.",
    seasons: [season(1, 10, 2020), season(2, 12, 2021), season(3, 12, 2023)]
  }),
  tv({
    id: 125988, name: "Silo", year: 2023, color: "#4a4030", popularity: 85,
    genres: ["Drama", "Sci-Fi", "Mystery"], providers: [APPLE],
    overview: "In a ruined world, thousands live in a giant underground silo — and some start to question why.",
    seasons: [season(1, 10, 2023), season(2, 10, 2025)]
  }),
  tv({
    id: 136311, name: "Shrinking", year: 2023, color: "#3a5a6a", popularity: 78,
    genres: ["Comedy", "Drama"], providers: [APPLE],
    overview: "A grieving therapist starts telling his patients exactly what he thinks, and his life gets messy in a new way.",
    seasons: [season(1, 10, 2023), season(2, 12, 2024)]
  }),
  tv({
    id: 66732, name: "Stranger Things", year: 2016, color: "#1a1a4a", popularity: 98,
    genres: ["Sci-Fi", "Drama", "Mystery"], providers: [NETFLIX],
    overview: "When a boy vanishes, a small town uncovers a mystery involving secret experiments, terrifying forces, and one strange girl.",
    seasons: [
      season(1, 8, 2016), season(2, 9, 2017), season(3, 8, 2019),
      season(4, ["Chapter One: The Hellfire Club", "Chapter Two: Vecna's Curse", "Chapter Three: The Monster and the Superhero", "Chapter Four: Dear Billy", "Chapter Five: The Nina Project", "Chapter Six: The Dive", "Chapter Seven: The Massacre at Hawkins Lab", "Chapter Eight: Papa", "Chapter Nine: The Piggyback"], 2022)
    ]
  }),
  tv({
    id: 203857, name: "The Diplomat", year: 2023, color: "#1a3050", popularity: 82,
    genres: ["Drama", "Thriller"], providers: [NETFLIX],
    overview: "A career diplomat is thrown into a crisis on the way to becoming ambassador to the United Kingdom.",
    seasons: [season(1, 8, 2023), season(2, 6, 2024)]
  }),
  tv({
    id: 250923, name: "Nobody Wants This", year: 2024, color: "#6a3040", popularity: 84,
    genres: ["Comedy", "Romance"], providers: [NETFLIX],
    overview: "An outspoken sex podcaster and a newly single rabbi fall for each other, to the surprise of almost everyone.",
    seasons: [season(1, 10, 2024)]
  }),
  tv({
    id: 225385, name: "Black Doves", year: 2024, color: "#201818", popularity: 76,
    genres: ["Thriller", "Drama"], providers: [NETFLIX],
    overview: "A spy in London tries to keep her marriage, her work, and a dangerous investigation from colliding.",
    seasons: [season(1, 6, 2024)]
  }),
  tv({
    id: 100088, name: "The Last of Us", year: 2023, color: "#3a5020", popularity: 97,
    genres: ["Drama", "Sci-Fi", "Adventure"], providers: [MAX],
    overview: "Twenty years after a pandemic, a hardened survivor takes a teenage girl across a ruined United States.",
    seasons: [
      season(1, ["When You're Lost in the Darkness", "Infected", "Long, Long Time", "Please Hold to My Hand", "Endure and Survive", "Kin", "Left Behind", "When We Are in Need", "Look for the Light"], 2023),
      season(2, ["Future Days", "Through the Valley", "The Path", "Day One", "Feel Her Love", "The Price", "Convergence"], 2025)
    ]
  }),
  tv({
    id: 94997, name: "House of the Dragon", year: 2022, color: "#4a1020", popularity: 93,
    genres: ["Drama", "Fantasy", "Action"], providers: [MAX],
    overview: "The Targaryen civil war begins, 200 years before the events of Game of Thrones.",
    seasons: [season(1, 10, 2022), season(2, 8, 2024)]
  }),
  tv({
    id: 111803, name: "The White Lotus", year: 2021, color: "#2a4060", popularity: 91,
    genres: ["Drama", "Comedy"], providers: [MAX],
    overview: "Guests and staff at an exclusive resort reveal the cracks in paradise over one week.",
    seasons: [season(1, 6, 2021), season(2, 7, 2022), season(3, 8, 2025)]
  }),
  tv({
    id: 194764, name: "The Penguin", year: 2024, color: "#1a1a1a", popularity: 87,
    genres: ["Crime", "Drama"], providers: [MAX],
    overview: "Oswald Cobb tries to fill the power vacuum in Gotham's underworld after the death of Carmine Falcone.",
    seasons: [season(1, 8, 2024)]
  }),
  tv({
    id: 106379, name: "Fallout", year: 2024, color: "#5a4a20", popularity: 95,
    genres: ["Sci-Fi", "Adventure", "Drama"], providers: [PRIME],
    overview: "In a world destroyed by nuclear war, a vault dweller heads to the surface and finds a very different America.",
    seasons: [season(1, ["The End", "The Target", "The Head", "The Ghouls", "The Past", "The Trap", "The Radio", "The Beginning"], 2024)]
  }),
  tv({
    id: 76479, name: "The Boys", year: 2019, color: "#5a1010", popularity: 92,
    genres: ["Action", "Comedy", "Sci-Fi"], providers: [PRIME],
    overview: "A group of vigilantes take on superheroes who have gone off the rails, and the company that made them.",
    seasons: [season(1, 8, 2019), season(2, 8, 2020), season(3, 8, 2022), season(4, 8, 2024)]
  }),
  tv({
    id: 108978, name: "Reacher", year: 2022, color: "#203040", popularity: 89,
    genres: ["Action", "Crime", "Drama"], providers: [PRIME],
    overview: "Jack Reacher, a drifting former military investigator, gets pulled into a murder in a small town.",
    seasons: [season(1, 8, 2022), season(2, 8, 2023), season(3, 8, 2025)]
  }),
  tv({
    id: 126308, name: "Shōgun", year: 2024, color: "#3a2010", popularity: 94,
    genres: ["Drama", "Adventure"], providers: [HULU, DISNEY],
    overview: "In 1600s Japan, a shipwrecked English sailor becomes a pawn, and then a player, in a war between warlords.",
    seasons: [season(1, ["Anjin", "Servants of Two Masters", "Tomorrow is Tomorrow", "The Eightfold Fence", "Broken to the Fist", "Ladies of the Willow World", "A Stick of Time", "The Abyss of Life", "Crimson Sky", "A Dream of a Dream"], 2024)]
  }),
  tv({
    id: 107113, name: "Only Murders in the Building", year: 2021, color: "#4a2040", popularity: 86,
    genres: ["Comedy", "Mystery", "Crime"], providers: [HULU],
    overview: "Three neighbors in a New York apartment building become unlikely friends when they start a true-crime podcast.",
    seasons: [season(1, 10, 2021), season(2, 10, 2022), season(3, 10, 2023), season(4, 10, 2024)]
  }),
  tv({
    id: 125935, name: "Abbott Elementary", year: 2021, color: "#c08030", popularity: 81,
    genres: ["Comedy"], providers: [HULU],
    overview: "A documentary crew follows the teachers at an underfunded Philadelphia public school.",
    seasons: [season(1, 13, 2021), season(2, 22, 2022), season(3, 22, 2024), season(4, 22, 2025)]
  }),
  tv({
    id: 83867, name: "Andor", year: 2022, color: "#201820", popularity: 88,
    genres: ["Sci-Fi", "Drama", "Adventure"], providers: [DISNEY],
    overview: "The path that turns Cassian Andor into a Rebel spy, years before Rogue One.",
    seasons: [season(1, 12, 2022), season(2, 12, 2025)]
  }),
  tv({
    id: 138501, name: "Agatha All Along", year: 2024, color: "#301848", popularity: 74,
    genres: ["Fantasy", "Comedy", "Adventure"], providers: [DISNEY],
    overview: "Agatha Harkness gathers a coven and walks the Witches' Road, with a mysterious teen in tow.",
    seasons: [season(1, 9, 2024)]
  }),
  tv({
    id: 103540, name: "Percy Jackson and the Olympians", year: 2023, color: "#204060", popularity: 79,
    genres: ["Adventure", "Fantasy", "Family"], providers: [DISNEY],
    overview: "A modern-day demigod discovers his father is Poseidon and sets out to prevent a war among the gods.",
    seasons: [season(1, 8, 2023)]
  }),
  tv({
    id: 120998, name: "Poker Face", year: 2023, color: "#203020", popularity: 77,
    genres: ["Mystery", "Comedy", "Crime"], providers: [PEACOCK],
    overview: "A woman with a gift for spotting lies is on the run, solving a new case in every town.",
    seasons: [season(1, 10, 2023), season(2, 12, 2025)]
  }),
  tv({
    id: 215943, name: "The Traitors", year: 2023, color: "#401010", popularity: 83,
    genres: ["Reality"], providers: [PEACOCK],
    overview: "A group of strangers at a castle must find the traitors among them before they are banished — or worse.",
    seasons: [season(1, 11, 2023), season(2, 12, 2024), season(3, 12, 2025)]
  }),
  tv({
    id: 153312, name: "Tulsa King", year: 2022, color: "#403020", popularity: 80,
    genres: ["Crime", "Drama", "Comedy"], providers: [PARAMOUNT],
    overview: "A New York mafia captain is released from prison and sent to Tulsa to start a new operation.",
    seasons: [season(1, 9, 2022), season(2, 10, 2024), season(3, 10, 2025)]
  }),
  tv({
    id: 157741, name: "Landman", year: 2024, color: "#5a3a20", popularity: 86,
    genres: ["Drama"], providers: [PARAMOUNT],
    overview: "A crisis manager in the West Texas oil patch tries to keep the rigs, the money, and his family from blowing up.",
    seasons: [season(1, 10, 2024)]
  }),
  tv({
    id: 113962, name: "Special Ops: Lioness", year: 2023, color: "#202830", popularity: 72,
    genres: ["Drama", "Thriller"], providers: [PARAMOUNT],
    overview: "A Marine is recruited into a CIA program that places women inside the circles of high-value targets.",
    seasons: [season(1, 8, 2023), season(2, 8, 2024)]
  }),
  tv({
    id: 156933, name: "Presumed Innocent", year: 2024, color: "#303848", popularity: 73,
    genres: ["Drama", "Crime", "Mystery"], providers: [APPLE],
    overview: "A prosecutor is charged with the murder of a colleague, and the case unravels his family and his office.",
    seasons: [season(1, 8, 2024)]
  }),
  movie({
    id: 823219, name: "Emily the Criminal", year: 2022, color: "#2a2030", popularity: 68, runtime: 97,
    genres: ["Crime", "Drama", "Thriller"], genreIds: [80, 18, 53], providers: [NETFLIX],
    overview: "A woman saddled with student debt gets pulled into a credit-card scam."
  }),
  movie({
    id: 550, name: "Fight Club", year: 1999, color: "#3a2020", popularity: 88, runtime: 139,
    genres: ["Drama"], genreIds: [18], providers: [MAX],
    overview: "An insomniac office worker and a soap maker start an underground fight club."
  })
];

export const MOCK_BY_ID = Object.fromEntries(MOCK_SHOWS.map(s => [s.id, s]));

export function mockSearch(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  return MOCK_SHOWS
    .map(s => {
      const name = s.name.toLowerCase();
      let score = 0;
      if (name === q) score = 100;
      else if (name.startsWith(q)) score = 80;
      else if (name.includes(q)) score = 60;
      else if (q.split(/\s+/).every(w => name.includes(w))) score = 40;
      return { s, score };
    })
    .filter(x => x.score)
    .sort((a, b) => b.score - a.score || b.s.popularity - a.s.popularity)
    .map(x => x.s);
}

/** Starter lists so the preview looks lived-in. */
export function demoState() {
  const now = "2026-12-02T18:00:00-05:00";
  const pick = (id, extra) => {
    const s = MOCK_BY_ID[id];
    if (!s) throw new Error("missing mock show " + id);
    return {
      id: s.id,
      name: s.name,
      year: s.year,
      overview: s.overview,
      poster: s.poster,
      posterColor: s.posterColor,
      genres: s.genres,
      genreIds: s.genreIds || [],
      runtime: s.runtime || 0,
      media: s.media || "tv",
      isMovie: !!s.isMovie,
      providers: s.providers,
      seasons: s.seasons,
      seasonCount: s.seasonCount,
      episodeCount: s.episodeCount,
      service: (s.providers[0] && s.providers[0].id) || "",
      addedAt: now,
      updatedAt: now,
      ...extra
    };
  };
  return {
    version: 1,
    updatedAt: now,
    shows: [
      pick(95396, { status: "watching", progress: { season: 2, episode: 3 } }),      // Severance, next S2E4
      pick(136315, { status: "watching", progress: { season: 3, episode: 6 } }),     // The Bear, next S3E7
      pick(100088, { status: "watching", progress: { season: 2, episode: 2 } }),     // Last of Us, next S2E3
      pick(95480, { status: "watching", progress: { season: 4, episode: 1 } }),      // Slow Horses, next S4E2
      pick(126308, { status: "want", progress: null }),                             // Shogun
      pick(106379, { status: "want", progress: null }),                             // Fallout
      pick(83867, { status: "want", progress: null }),                              // Andor
      pick(97546, { status: "finished", progress: { season: 3, episode: 12 } }),    // Ted Lasso
      pick(66732, { status: "finished", progress: { season: 4, episode: 9 } }),    // Stranger Things
      pick("movie:823219", { status: "finished", progress: null }),                // Emily the Criminal, watched
      pick("movie:550", { status: "want", progress: null })                        // Fight Club
    ]
  };
}
