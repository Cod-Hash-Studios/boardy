import type { LibraryDevice, LibraryKind, LibraryType } from "@app/types/modules/library/enums";

/**
 * What the words of a request mean in the library's own: English and French, no accents, plurals
 * left out, `*` for whatever ends a word. The longest expression wins, so "agence immobiliere" is
 * a real estate agency and never an agency. The weights go to 3, a trade the reference is made for.
 */
export interface Meaning {
  readonly said: string;
  /** The trades of the catalogue it calls for. */
  readonly for?: Readonly<Record<string, number>>;
  readonly kind?: LibraryKind;
  /** What the screen asked for is for, and what it is drawn on. */
  readonly type?: LibraryType;
  readonly device?: LibraryDevice;
  /** Words of a reference's style that answer it. */
  readonly style?: readonly string[];
  readonly ground?: "dark" | "light";
  readonly colour?: string;
}

export const TRADES: readonly Meaning[] = [
  {
    said: "chair, armchair, sofa, couch, table, lamp, furniture, fauteuil, chaise, canape, meuble, mobilier, lampe, luminaire, ceramic*, pottery, poterie, vase, carpenter, cabinetmaker, ebenist*, menuisi*, interior design, decoration, homeware, wood*, bois, craft*, artisan*, handmade, fait main",
    for: { "design object": 3, craft: 3, home: 3, "household product": 2, "product launch": 1 },
  },
  {
    said: "restaurant, bistro*, brasserie, trattoria, pizzeria, resto, gastronom*, chef, tapas, sushi, cuisine, diner",
    for: {
      restaurant: 3,
      bistro: 3,
      "food group": 3,
      hospitality: 2,
      cafe: 1.5,
      food: 1,
      "fast food": 1,
    },
  },
  {
    said: "burger, fast food, street food, food truck, snack, kebab, tacos, pizza, fried chicken, hot dog",
    for: { "fast food": 3, burger: 3, "street food": 3, delivery: 2, restaurant: 1.5, food: 1 },
  },
  {
    said: "coffee, cafe, coffee shop, roaster*, torrefact*, barista, tea room, salon de the, bakery, boulangerie, patisserie, pastry",
    for: { cafe: 3, coffee: 3, "local shop": 2, restaurant: 1.5, bistro: 1, food: 1 },
  },
  {
    said: "food, grocery, epicerie, olive oil, huile, honey, miel, jam, confiture, farm, ferme, organic, bio, chocolate, chocolat, wine, vin, vigneron, winery, beer, biere, drink, boisson, snack bar, sauce, cheese, fromage*, maraich*",
    for: { food: 3, grocery: 3, "organic product": 3, farm: 3, packaging: 1.5 },
  },
  {
    said: "hotel, chambre d hote, guest house, guesthouse, bed and breakfast, gite, airbnb, holiday rental, vacation rental, location de vacance, resort, villa, auberge, riad",
    for: { hotel: 3, "apartment rental": 3, hospitality: 2.5, residence: 1.5, travel: 1 },
  },
  {
    said: "real estate, immobili*, realtor, property, appartement, apartment, architect*, tower, residence, housing, promot* immobili*, agence immobiliere, real estate agency",
    for: {
      "real estate": 3,
      architecture: 3,
      residence: 3,
      "apartment rental": 2,
      luxury: 1,
      hotel: 1,
    },
  },
  {
    said: "travel, voyage, trip, flight, vol, airline, airport, tourism*, travel agency, agence de voyage, itinerary",
    for: { travel: 3, "flight tracking": 3, "apartment rental": 1.5, hotel: 1.5, hospitality: 1 },
  },
  {
    said: "event, evenement, evenementiel, party, soiree, fete, wedding, mariage, invitation, ticket*, billet*, concert, conference, meetup, club",
    for: { events: 3, event: 3, invitations: 3, festival: 3, ticketing: 2, community: 1 },
  },
  {
    said: "festival, fair, foire, salon, biennale, street party, fete de la musique, music festival, festival de musique",
    for: { festival: 3, event: 3, events: 2, culture: 1.5, city: 1 },
  },
  {
    said: "bank*, banque, bancaire, fintech, payment, paiement, wallet, credit card, carte bancaire, money, argent, budget, neobank*, invoic*, factur*, accounting, comptab*",
    for: { fintech: 3, payments: 3, wallet: 3, card: 2.5, finance: 2, saas: 0.5 },
  },
  {
    said: "finance, investment, investissement, invest*, fund, fond d investissement, hedge fund, asset management, gestion de patrimoine, trading, fiduciaire, insurance, assurance, venture capital, law firm, lawyer, avocat, notaire, legal, juridique, consulting, conseil, cabinet d avocat, cabinet de conseil",
    for: { finance: 3, investment: 3, institution: 2.5, "b2b service": 1.5, card: 1, fintech: 1 },
  },
  {
    said: "crypto, web3, blockchain, bitcoin, nft, token",
    for: { crypto: 3, wallet: 2, fintech: 1.5, gaming: 1, tech: 1 },
  },
  {
    said: "saas, software, logiciel, dashboard, tableau de bord, crm, b2b, platform, plateforme, startup, start up, tool, outil",
    for: { saas: 3, productivity: 1.5, b2b: 1.5, "developer tool": 1 },
  },
  {
    said: "productivity, productivite, todo, to do, to do list, task, tache, project management, gestion de projet, note*, prise de note, planner, calendar, calendrier, agenda, scheduling, booking, reservation, rendez vou",
    for: { productivity: 3, notes: 2, "notes app": 2, scheduling: 2.5, saas: 1 },
  },
  {
    said: "developer, developpeur, dev tool, api, sdk, code, coding, open source, devops, cli, database, hosting, hebergement, cloud, infrastructure, server, serveur, data center, email api",
    for: { "developer tool": 3, api: 3, infrastructure: 2.5, saas: 1, hardware: 0.5 },
  },
  {
    said: "ai, ia, artificial intelligence, intelligence artificielle, chatbot, assistant, agent, llm, gpt, copilot, machine learning",
    for: { "ai app": 3, ai: 3, assistant: 3, saas: 0.5 },
  },
  {
    said: "marketing, growth, ads, pub, publicite, newsletter, crm marketing",
    for: { marketing: 3, "b2b service": 1.5, saas: 1 },
  },
  {
    said: "agency, agence, studio, freelance, portfolio, designer, design studio, creative, creatif, graphist*, photograph*, videast*, videographer, film studio, motion design*, branding, webdesign*, 3d artist, illustrat*",
    for: {
      agency: 3,
      studio: 3,
      portfolio: 3,
      "design studio": 3,
      "branding studio": 3,
      "creative studio": 3,
      "video studio": 2.5,
    },
  },
  {
    said: "personal site, site personnel, personal brand, personal website, resume, cv, influenc*, creator, createur, coach, speaker, author, auteur, musician, musicien, artist*, singer, chanteu*, dj",
    for: { "personal brand": 3, portfolio: 2.5, athlete: 2, personal: 1, studio: 0.5 },
  },
  {
    said: "sport*, athlet*, football, soccer, running, runner, course a pied, tennis, padel, cycling, velo, bike, bicycle, racing, course automobile, pilote, formula 1, gym, salle de sport, fitness, crossfit, surf*, ski, boxing, boxe",
    for: { sport: 3, athlete: 3, "personal brand": 1.5, team: 1.5, wellness: 1, habit: 1 },
  },
  {
    said: "meditation, wellness, bien etre, yoga, habit, habitude, sleep, sommeil, mindfulness, mental health, sante mentale, spa, massage, therap*, psycholog*, journal*",
    for: { wellness: 3, wellbeing: 3, habit: 3, health: 1.5, personal: 1.5, "notes app": 0.5 },
  },
  {
    said: "health, sante, medical, medecin, doctor, docteur, clinic, clinique, hospital, hopital, dentist*, dentaire, pharma*, patient, medicine, medicament, infirm*, kine, veterinair*, vet, laboratory, laboratoire",
    for: { health: 3, pharma: 3, biotech: 2, science: 2, wellbeing: 1, supplements: 1 },
  },
  {
    said: "biotech, science, scientific, scientifique, research, recherche, lab, labo, molecule, dna, adn, genom*",
    for: { biotech: 3, science: 3, research: 2, pharma: 2, health: 1 },
  },
  {
    said: "cosmetic*, cosmetique, beauty, beaute, skincare, soin, makeup, maquillage, perfume, parfum, shampoo, savon, soap, vitamin*, supplement, complement alimentaire, protein*",
    for: { cosmetics: 3, supplements: 3, packaging: 1.5, "household product": 1.5, health: 0.5 },
  },
  {
    said: "fashion, mode, clothes, clothing, vetement, streetwear, sneaker, basket, shoe, chaussure, jewel*, bijou*, bijouterie, watch, montre, bag, sac, luxury, luxe, haut de gamme, high end",
    for: { luxury: 3, "design object": 2, campaign: 2, cosmetics: 1.5, "product launch": 1.5 },
  },
  {
    said: "shop, store, boutique, magasin, e commerce, ecommerce, online store, boutique en ligne, vendre, sell, dtc, product page, fiche produit",
    for: { shop: 2.5, packaging: 1, grocery: 0.5, "household product": 1 },
    kind: "shop",
  },
  {
    said: "packaging, emballage, bottle, bouteille, household, menager, cleaning product, nettoyage",
    for: { packaging: 3, "household product": 3, cosmetics: 1, food: 1 },
  },
  {
    said: "headphone, earbud, casque, ecouteur, enceinte, audio, sound, son, music, musique, synth*, podcast, radio, instrument",
    for: { audio: 3, electronics: 2, "product launch": 1 },
  },
  {
    said: "gadget, electronic, electronique, hardware, device, appareil, objet connecte, connected object, tablet, tablette, computer, ordinateur, phone, smartphone, telephone, robot*, drone, camera, console",
    for: { electronics: 3, hardware: 3, "product launch": 2, "design object": 1 },
  },
  {
    said: "product launch, lancement, launch, new product, nouveau produit, teaser, kickstarter, crowdfunding",
    for: { "product launch": 3, "brand launch": 3, campaign: 2, electronics: 0.5 },
  },
  {
    said: "game, jeu, jeu video, video game, gaming, esport*, comic, bande dessinee, manga, movie, cinema, film, serie, anime",
    for: { game: 3, gaming: 3, comic: 2.5, film: 2.5, universe: 2, toy: 1.5 },
  },
  {
    said: "toy, jouet, kid, enfant, children, baby, bebe, puericulture, creche",
    for: { toy: 3, game: 2, consumer: 1, "household product": 1 },
  },
  {
    said: "factory, usine, industr*, manufactur*, machine, engineering, ingenier*, aerospace, aeronautique, defense, construction, btp, batiment, chantier, metal*, usinage, logisti*, transport*, truck, camion",
    for: { industry: 3, manufacturing: 3, engineering: 3, infrastructure: 1.5, b2b: 1 },
  },
  {
    said: "energy, energie, solar, solaire, panneau solaire, climate, climat, battery, batterie, electric car, voiture electrique, wind power, eolien*, sustainab*, ecolog*, renouvelable",
    for: { energy: 3, climate: 3, industry: 2, infrastructure: 0.5 },
  },
  {
    said: "museum, musee, gallery, galerie, exhibition, exposition, culture, culturel*, theatre, theater, opera, heritage, patrimoine",
    for: { museum: 3, culture: 3, books: 1, festival: 1.5, school: 1 },
  },
  {
    said: "school, ecole, university, universite, education, formation, course online, cours en ligne, online course, student, etudiant, learning, apprendre, institute, institut, bootcamp",
    for: { school: 3, research: 2, culture: 1, community: 0.5 },
  },
  {
    said: "book, livre, publisher, editeur, maison d edition, magazine, library, librairie, bookshop, bookstore, bibliotheque, novel, roman, blog",
    for: { books: 3, publisher: 3, culture: 1.5, "local shop": 0.5 },
  },
  {
    said: "nonprofit, non profit, ong, ngo, charity, association, asso, caritat*, humanitaire, foundation, fondation, activis*, donation, don, solidaire",
    for: { nonprofit: 3, activism: 3, community: 1, climate: 0.5 },
  },
  {
    said: "social network, reseau social, community, communaute, dating, rencontre, forum, friend, ami",
    for: { community: 3, consumer: 2, events: 1, invitations: 1 },
  },
  {
    said: "inspiration, moodboard, mood board, bookmark, favori, collection, search engine, moteur de recherche",
    for: { inspiration: 3, search: 3, "creative tool": 3 },
  },
  {
    said: "font, typeface, typographie, police, police de caractere, icon, icone, colour palette, color palette, palette",
    for: { "creative tool": 3, "design studio": 1 },
  },
  {
    said: "design tool, outil de design, creative tool, video editor, montage video, photo editor",
    for: { "creative tool": 3, "video studio": 1, saas: 1 },
  },
  { said: "mac app, macos, desktop app, windows app", for: { "mac app": 3 }, kind: "app" },
  {
    said: "app, application, appli, mobile app, ios, iphone, android, mobile, application mobile, appli mobile",
    for: { "mobile app": 2 },
    kind: "app",
  },
];

export const SCREENS: readonly Meaning[] = [
  {
    said: "landing, landing page, homepage, home page, page d accueil, site vitrine",
    type: "landing",
  },
  {
    said: "pricing, pricing page, price, tarif, tarification, page de tarif, grille tarifaire, grille de tarif, prix, page de prix, subscription, abonnement",
    type: "pricing",
  },
  {
    said: "product page, product detail, fiche produit, page produit, page d un produit",
    type: "product",
  },
  {
    said: "sign in, signin, sign up, signup, log in, login, connexion, connecter, page de connexion, ecran de connexion, inscription, authentication, authentification, password, mot de passe",
    type: "sign-in",
  },
  {
    said: "onboarding, welcome screen, ecran d accueil, ecran de bienvenue, first step, premiers pas, questionnaire, quiz, wizard",
    type: "onboarding",
  },
  {
    said: "dashboard, tableau de bord, analytic*, statistic*, statistique, stat, chart, graph, graphique, kpi, metric*, metrique, monitoring, reporting, admin panel, back office, backoffice",
    type: "dashboard",
  },
  {
    said: "list, liste, inbox, boite de reception, feed, fil d actualite, catalog, catalogue, directory, annuaire, data table, tableau de donnee, listing, kanban, gallery of item",
    type: "list",
  },
  {
    said: "detail, detail page, page de detail, detail view, fiche, profile, profil, profile page, page de profil",
    type: "detail",
  },
  {
    said: "editor, text editor, code editor, image editor, photo editor, video editor, editeur de texte, editeur de code, editeur d image, editeur video, canvas, whiteboard, tableau blanc, design tool, outil de design, playground",
    type: "editor",
  },
  {
    said: "search, search page, search result, recherche, page de recherche, resultat de recherche, search engine, moteur de recherche, filter, filtre",
    type: "search",
  },
  { said: "map, carte, plan de ville, itinerary, itineraire, gps, geolocation", type: "map" },
  {
    said: "checkout, cart, shopping cart, basket page, panier, payment page, page de paiement, tunnel de commande, tunnel d achat, passer commande, order form, bon de commande, booking, booking page, reservation, reserver, page de reservation",
    type: "checkout",
  },
  {
    said: "setting, settings page, preference, parametre, reglage, configuration, account page, my account, mon compte",
    type: "settings",
  },
  {
    said: "article, blog, blog post, doc, documentation, changelog, release note, note de version, help center, centre d aide, magazine, reading, lecture, wiki",
    type: "reading",
  },
  { said: "chat, chatbot, messag*, messenger, conversation, discussion", type: "chat" },
  {
    said: "mobile, mobile app, iphone, android, ios, on a phone, on phone, phone screen, sur telephone, sur mobile, ecran de telephone, application mobile, appli mobile, app mobile, responsive",
    device: "phone",
  },
  { said: "desktop, desktop app, on a computer, sur ordinateur", device: "computer" },
];

export const LOOKS: readonly Meaning[] = [
  {
    said: "dark, sombre, dark mode, black, noir*, night, nuit",
    style: ["black", "dark"],
    ground: "dark",
  },
  { said: "light, clair*, white, blanc*, bright", style: ["white", "light page"], ground: "light" },
  {
    said: "minimal*, epure*, sobre, simple, clean, quiet, calm*, discret*, understated, airy, aere*, apple style",
    style: ["quiet", "calm", "few words", "lots of space", "plain", "one icon", "silent"],
  },
  {
    said: "playful, fun, joyeu*, cheerful, colorful, colourful, colore*, amusant, drole, funny, ludique, vif*, pop",
    style: ["playful", "fun", "cheerful", "bright colours", "pop", "friendly", "colourful"],
  },
  {
    said: "friendly, warm, chaleureu*, cosy, cozy, convivial*, doux, douce, gentle, soft",
    style: ["warm", "friendly", "gentle", "soft", "human"],
  },
  {
    said: "bold, impactful, percutant*, loud, fort*, audacieu*, brutal*, giant, geant*, enorme, huge, big type, grosse typo, gros titre",
    style: ["giant", "huge", "loud", "bold", "brutal", "blocky"],
  },
  {
    said: "elegant*, refined, raffine*, serif, editorial, chic, classic, classique, literary, premium",
    style: ["serif", "literary", "classic", "small spaced capitals"],
  },
  {
    said: "cinematic, cinematographique, immersive, immersif, immersive video, video, full screen, plein ecran",
    style: ["full video", "full film", "full photo", "cinematic", "product film"],
  },
  {
    said: "photo, photographie, photography, picture, real photo, vraie photo",
    style: ["full photo", "product photo", "real places", "photos"],
  },
  {
    said: "illustration, illustrated, illustre*, drawing, drawn, dessin*, hand drawn, painted, peint*, cartoon, character, personnage, mascot*",
    style: [
      "illustration",
      "illustrated",
      "drawing",
      "drawn",
      "painted",
      "painting",
      "engraving",
      "character",
    ],
  },
  {
    said: "technical, technique, precise, precis*, scientific look, blueprint, monospace, terminal",
    style: ["technical", "precise", "blueprint", "monospace", "terminal"],
  },
  { said: "futurist*, futuristic, sci fi, science fiction", style: ["science fiction", "glowing"] },
  { said: "grid, grille, bento", style: ["grid"] },
  { said: "poster, affiche, flyer", style: ["poster", "flat colour", "hand drawing"] },
  {
    said: "retro, vintage, old school, ancien*, nostalgi*",
    style: ["engraving", "typewriter", "painted tiles", "archive"],
  },
  { said: "3d, webgl, three js, threejs, spline, blender", kind: "3d" },
  {
    said: "logo, identity, identite, identite visuelle, brand, marque, charte graphique",
    kind: "brand",
  },
  {
    said: "site, website, landing, landing page, page, web, site web, homepage, page d accueil",
    kind: "site",
  },
];

export const COLOURS: readonly Meaning[] = [
  { said: "red, rouge", colour: "#d9202c" },
  { said: "orange", colour: "#ff6a1c" },
  { said: "yellow, jaune", colour: "#ffc93a" },
  { said: "green, vert*", colour: "#3fae4a" },
  { said: "acid green, lime, neon green, vert fluo, vert acide", colour: "#b6fa0b" },
  { said: "dark green, forest green, vert fonce, vert sapin, vert foret", colour: "#0d3b22" },
  { said: "teal, turquoise, cyan", colour: "#1fa7a0" },
  { said: "blue, bleu*", colour: "#1f5fe0" },
  { said: "navy, navy blue, dark blue, bleu marine, bleu nuit, bleu fonce", colour: "#01264a" },
  { said: "light blue, sky blue, bleu ciel, bleu clair", colour: "#7cc4f5" },
  { said: "purple, violet*, mauve, lilac, lila", colour: "#7a5cf0" },
  { said: "pink, rose", colour: "#ff9ddf" },
  { said: "burgundy, bordeaux", colour: "#6e2230" },
  { said: "brown, brun*, marron", colour: "#7a4b2a" },
  { said: "beige, cream, creme, ecru, sable, sand", colour: "#f4ead8" },
  { said: "grey, gray, gris*", colour: "#b9b9bb" },
];

/** Turns what follows it round, up to the next comma: "pas trop sombre", "without 3D". */
export const NEGATIONS: ReadonlySet<string> = new Set(
  "no not without never pas sans ni aucun aucune jamais avoid eviter".split(" "),
);
/** What follows names a site to come near: "like Linear", "comme Cosmos". */
export const LIKENESS: ReadonlySet<string> = new Set(
  "like comme similar inspired inspire facon genre".split(" "),
);
/** Said in every request, and in the references' own words too: it tells none from another. */
export const EMPTY_WORDS: ReadonlySet<string> = new Set(
  "the and for with that this from into our your their about want need make made making new have has are was one two some very more les des une un pour avec dan sur mon notre nos votre leur que qui est sont veux voudrai voudrais besoin faire faut fai cree creer nouveau nouvelle tres plu bien build create design project projet something quelque chose like comme style big good great best beau belle joli nice".split(
    " ",
  ),
);
