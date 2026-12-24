/**
 * The towns that the picture of each story shows: every town of data/places.json whose centre is inside it.
 * atlas.test.ts compares this list with that file and with the corners of each story.
 */
const BY_STORY: Record<string, Record<string, string>> = {
  pinatubo: {},
  sanroque: {},
  manila: { "Metro Manila": "Makati, Mandaluyong, Manila, Pasay, Pasig, Pateros, San Juan, Taguig" },
  subic: { Zambales: "Olongapo, Subic, Subic Bay Freeport Zone" },
  taal: { Batangas: "Laurel, Talisay", Cavite: "Tagaytay" },
  bulacan: { Bulacan: "Balagtas" },
  mapanuepe: { Zambales: "Castillejos" },
  santacruz: { Zambales: "Santa Cruz" },
  macabebe: { Bulacan: "Hagonoy", Pampanga: "Macabebe, Masantol" },
  botolan: { Zambales: "Iba" },
  kawit: {
    Cavite: "Bacoor, Cavite City, General Trias, Imus, Kawit, Noveleta, Rosario, Tanza",
    "Metro Manila": "Las Piñas",
  },
  calamba: { Cavite: "Carmona", Laguna: "Cabuyao, Calamba, Pulong Santa Cruz, Santa Rosa" },
  dasmarinas: { Cavite: "Dasmariñas, General Trias" },
  newclark: { Tarlac: "Capas" },
  tayug: { Pangasinan: "Asingan, Natividad, San Manuel, San Nicolas, San Quintin, Santa Maria, Tayug" },
  navotas: { "Metro Manila": "Bagong Barrio, Caloocan, Malabon, Navotas, Tanza, Valenzuela", Bulacan: "Meycauayan, Obando" },
  solar: { "Nueva Ecija": "General Tinio, Peñaranda" },
  // The centre of Quezon City is outside this picture, but it shows the north of the city.
  lamesa: { "Metro Manila": "Bagong Silang, Bagong Silangan, Commonwealth, Quezon City", Rizal: "San Mateo" },
  alabang: { "Metro Manila": "Las Piñas, Muntinlupa, Parañaque, Tunasan", Laguna: "San Pedro" },
  gensan: { "South Cotabato": "General Santos" },
  cagayandeoro: { "Misamis Oriental": "Cagayan de Oro" },
  davao: { "Davao del Norte": "Babak", "Davao del Sur": "Davao" },
  tuguegarao: { Cagayan: "Enrile, Solana, Tuguegarao" },
  pulangi: { Bukidnon: "Maramag" },
  tagoloan: { "Misamis Oriental": "Tagoloan, Villanueva" },
  kabacan: { Cotabato: "Kabacan" },
  // Mactan is an island, not a town of data/places.json.
  cebu: { Cebu: "Cebu, Consolacion, Lapu-Lapu, Liloan, Mactan, Mandaue, Minglanilla, Talisay" },
  tacloban: { Leyte: "Panalanoy, Santa Fe, Tacloban" },
};

export const STORY_TOWNS = Object.fromEntries(
  Object.entries(BY_STORY).map(([id, provinces]) => [
    id,
    Object.entries<string>(provinces).flatMap(([province, names]) => names.split(", ").map((name) => ({ name, province }))),
  ]),
);
