import type { StaticImageData } from "next/image";
import type { LibraryPicture } from "../picture";
import genAgendaLarge from "./images/gen-agenda.webp";
import genAgendaSmall from "./images/gen-agenda-320.webp";
import genAgendaMedium from "./images/gen-agenda-640.webp";
import genCoffeeLarge from "./images/gen-coffee.webp";
import genCoffeeSmall from "./images/gen-coffee-320.webp";
import genCoffeeMedium from "./images/gen-coffee-640.webp";
import genPodcastLarge from "./images/gen-podcast.webp";
import genPodcastSmall from "./images/gen-podcast-320.webp";
import genPodcastMedium from "./images/gen-podcast-640.webp";
import genSneakerLarge from "./images/gen-sneaker.webp";
import genSneakerSmall from "./images/gen-sneaker-320.webp";
import genSneakerMedium from "./images/gen-sneaker-640.webp";
import genSolarLarge from "./images/gen-solar.webp";
import genSolarSmall from "./images/gen-solar-320.webp";
import genSolarMedium from "./images/gen-solar-640.webp";
import genTravelLarge from "./images/gen-travel.webp";
import genTravelSmall from "./images/gen-travel-320.webp";
import genTravelMedium from "./images/gen-travel-640.webp";
import scApCourtLarge from "./images/sc-ap-court.webp";
import scApCourtSmall from "./images/sc-ap-court-320.webp";
import scApCourtMedium from "./images/sc-ap-court-640.webp";
import scApFinLarge from "./images/sc-ap-fin.webp";
import scApFinSmall from "./images/sc-ap-fin-320.webp";
import scApFinMedium from "./images/sc-ap-fin-640.webp";
import scApMusicLarge from "./images/sc-ap-music.webp";
import scApMusicSmall from "./images/sc-ap-music-320.webp";
import scApMusicMedium from "./images/sc-ap-music-640.webp";
import scApRideLarge from "./images/sc-ap-ride.webp";
import scApRideSmall from "./images/sc-ap-ride-320.webp";
import scApRideMedium from "./images/sc-ap-ride-640.webp";
import scApRunLarge from "./images/sc-ap-run.webp";
import scApRunSmall from "./images/sc-ap-run-320.webp";
import scApRunMedium from "./images/sc-ap-run-640.webp";
import scIdFlowLarge from "./images/sc-id-flow.webp";
import scIdFlowSmall from "./images/sc-id-flow-320.webp";
import scIdFlowMedium from "./images/sc-id-flow-640.webp";
import scIdIconsLarge from "./images/sc-id-icons.webp";
import scIdIconsSmall from "./images/sc-id-icons-320.webp";
import scIdIconsMedium from "./images/sc-id-icons-640.webp";
import scIdMoodLarge from "./images/sc-id-mood.webp";
import scIdMoodSmall from "./images/sc-id-mood-320.webp";
import scIdMoodMedium from "./images/sc-id-mood-640.webp";
import scIdNotesLarge from "./images/sc-id-notes.webp";
import scIdNotesSmall from "./images/sc-id-notes-320.webp";
import scIdNotesMedium from "./images/sc-id-notes-640.webp";
import scSiBikeLarge from "./images/sc-si-bike.webp";
import scSiBikeSmall from "./images/sc-si-bike-320.webp";
import scSiBikeMedium from "./images/sc-si-bike-640.webp";
import scSiStudioLarge from "./images/sc-si-studio.webp";
import scSiStudioSmall from "./images/sc-si-studio-320.webp";
import scSiStudioMedium from "./images/sc-si-studio-640.webp";

/** Next hands a picture's address and size, a test its path alone. */
const addressOf = (file: StaticImageData | string) => (typeof file === "string" ? file : file.src);

/**
 * The pictures offered to start from, all ours, each with what may be kept of it (STA-05). Every
 * page works with none.
 */
export const LIBRARY: readonly LibraryPicture[] = [
  {
    id: "sc-si-bike",
    title: "A bike shop's page, a road bike over its giant name",
    small: addressOf(scSiBikeSmall),
    medium: addressOf(scSiBikeMedium),
    large: addressOf(scSiBikeLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "name", label: "the giant name behind the bike", area: { x: 18, y: 8, w: 60, h: 46 } },
      { id: "object", label: "the bike standing alone", area: { x: 8, y: 14, w: 84, h: 76 } },
      { id: "grey", label: "the pale grey", swatch: "#d4d5d8" },
      { id: "specs", label: "the line of figures", area: { x: 0, y: 88, w: 100, h: 12 } },
    ],
  },
  {
    id: "gen-sneaker",
    title: "A sneaker on orange, over the letters of its name",
    small: addressOf(genSneakerSmall),
    medium: addressOf(genSneakerMedium),
    large: addressOf(genSneakerLarge),
    width: 1200,
    height: 1200,
    keep: [
      { id: "title", label: "the giant title", area: { x: 1, y: 7, w: 98, h: 47 } },
      { id: "orange", label: "the orange", swatch: "#ff5a00" },
      { id: "object", label: "the object over the letters", area: { x: 1, y: 26, w: 98, h: 60 } },
      { id: "bar", label: "the price bar", area: { x: 0, y: 86, w: 100, h: 14 } },
    ],
  },
  {
    id: "sc-ap-music",
    title: "A music player on a phone, its cover in waves of colour",
    small: addressOf(scApMusicSmall),
    medium: addressOf(scApMusicMedium),
    large: addressOf(scApMusicLarge),
    width: 941,
    height: 1672,
    keep: [
      { id: "cover", label: "the waves of the cover", area: { x: 2, y: 7, w: 96, h: 43 } },
      { id: "title", label: "the big title", area: { x: 4, y: 51, w: 62, h: 11 } },
      { id: "button", label: "the round button", area: { x: 38, y: 75, w: 24, h: 13 } },
      { id: "colours", label: "orange turning to violet", area: { x: 2, y: 20, w: 96, h: 26 } },
    ],
  },
  {
    id: "gen-solar",
    title: "A house's solar power, in lime on dark green",
    small: addressOf(genSolarSmall),
    medium: addressOf(genSolarMedium),
    large: addressOf(genSolarLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "circle", label: "the big circle", area: { x: 1, y: 19, w: 39, h: 62 } },
      { id: "green", label: "the dark green", swatch: "#06251a" },
      { id: "lime", label: "the lime", swatch: "#b6f53c" },
      { id: "chart", label: "the curve of the day", area: { x: 40, y: 14, w: 59, h: 41 } },
    ],
  },
  {
    id: "sc-id-mood",
    title: "A mood board of concrete, linen, red neon and leaves",
    small: addressOf(scIdMoodSmall),
    medium: addressOf(scIdMoodMedium),
    large: addressOf(scIdMoodLarge),
    width: 1200,
    height: 1200,
    keep: [
      { id: "materials", label: "the materials", area: { x: 0, y: 0, w: 100, h: 55 } },
      { id: "colours", label: "the five colours", area: { x: 0, y: 56, w: 100, h: 17 } },
      { id: "letters", label: "the letters with serifs", area: { x: 0, y: 74, w: 100, h: 25 } },
      { id: "red", label: "the red", swatch: "#d40a05" },
    ],
  },
  {
    id: "sc-si-studio",
    title: "An architect's page, a curved house beside a thin title",
    small: addressOf(scSiStudioSmall),
    medium: addressOf(scSiStudioMedium),
    large: addressOf(scSiStudioLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "title", label: "the thin title", area: { x: 3, y: 15, w: 40, h: 26 } },
      { id: "photo", label: "the photo with round corners", area: { x: 47, y: 11, w: 53, h: 87 } },
      { id: "cream", label: "the cream", swatch: "#faf5f0" },
      { id: "list", label: "the numbered list", area: { x: 3, y: 70, w: 42, h: 24 } },
    ],
  },
  {
    id: "gen-podcast",
    title: "A podcast's player, in lilac, plum and yellow",
    small: addressOf(genPodcastSmall),
    medium: addressOf(genPodcastMedium),
    large: addressOf(genPodcastLarge),
    width: 1200,
    height: 1200,
    keep: [
      { id: "colours", label: "lilac with plum and yellow", area: { x: 2, y: 2, w: 98, h: 96 } },
      { id: "wave", label: "the wave of the sound", area: { x: 3, y: 28, w: 94, h: 15 } },
      { id: "play", label: "the big play button", area: { x: 18, y: 44, w: 64, h: 24 } },
      { id: "chapters", label: "the list of chapters", area: { x: 2, y: 66, w: 96, h: 32 } },
    ],
  },
  {
    id: "sc-ap-run",
    title: "A running app, a runner at sunset over its figures",
    small: addressOf(scApRunSmall),
    medium: addressOf(scApRunMedium),
    large: addressOf(scApRunLarge),
    width: 941,
    height: 1672,
    keep: [
      {
        id: "photo",
        label: "the photo with the figure on it",
        area: { x: 0, y: 16, w: 100, h: 32 },
      },
      { id: "rings", label: "the three rings", area: { x: 4, y: 49, w: 92, h: 18 } },
      { id: "orange", label: "the orange", swatch: "#fb6305" },
      { id: "week", label: "the row of days", area: { x: 3, y: 68, w: 94, h: 9 } },
    ],
  },
  {
    id: "gen-coffee",
    title: "A roastery's page, a bag of coffee on its beans",
    small: addressOf(genCoffeeSmall),
    medium: addressOf(genCoffeeMedium),
    large: addressOf(genCoffeeLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "title", label: "the title with serifs", area: { x: 1, y: 14, w: 38, h: 39 } },
      { id: "photo", label: "the warm photo", area: { x: 40, y: 7, w: 60, h: 70 } },
      { id: "cream", label: "the cream", swatch: "#fbefe2" },
      { id: "origins", label: "the row of origins", area: { x: 0, y: 78, w: 100, h: 20 } },
    ],
  },
  {
    id: "sc-ap-fin",
    title: "An account's page, mint green on near black",
    small: addressOf(scApFinSmall),
    medium: addressOf(scApFinMedium),
    large: addressOf(scApFinLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "balance", label: "the big balance", area: { x: 7, y: 9, w: 46, h: 13 } },
      { id: "chart", label: "the curve and its shade", area: { x: 7, y: 25, w: 58, h: 42 } },
      { id: "mint", label: "the mint green", swatch: "#5fe0a0" },
      { id: "card", label: "the shining card", area: { x: 66, y: 2, w: 33, h: 22 } },
    ],
  },
  {
    id: "gen-travel",
    title: "A trip to plan, a map beside three photos and their prices",
    small: addressOf(genTravelSmall),
    medium: addressOf(genTravelMedium),
    large: addressOf(genTravelLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "map", label: "the map and its dotted line", area: { x: 0, y: 28, w: 54, h: 55 } },
      { id: "photos", label: "a photo beside each price", area: { x: 55, y: 11, w: 45, h: 88 } },
      { id: "colours", label: "navy with coral", area: { x: 0, y: 0, w: 100, h: 12 } },
      { id: "search", label: "the search bar", area: { x: 20, y: 1, w: 79, h: 9 } },
    ],
  },
  {
    id: "sc-id-icons",
    title: "A set of icons in line, one lit in violet",
    small: addressOf(scIdIconsSmall),
    medium: addressOf(scIdIconsMedium),
    large: addressOf(scIdIconsLarge),
    width: 1200,
    height: 1200,
    keep: [
      { id: "line", label: "icons in one line", area: { x: 0, y: 11, w: 100, h: 88 } },
      { id: "tiles", label: "the dark tiles", area: { x: 1, y: 48, w: 60, h: 34 } },
      { id: "lit", label: "one tile lit", area: { x: 38, y: 28, w: 24, h: 21 } },
    ],
  },
  {
    id: "gen-agenda",
    title: "A week at a glance, in blocks of bright colour",
    small: addressOf(genAgendaSmall),
    medium: addressOf(genAgendaMedium),
    large: addressOf(genAgendaLarge),
    width: 1200,
    height: 1200,
    keep: [
      { id: "blocks", label: "the blocks of colour", area: { x: 0, y: 10, w: 100, h: 90 } },
      { id: "type", label: "the thick, round letters", area: { x: 2, y: 14, w: 48, h: 42 } },
      { id: "icons", label: "the heavy icons", area: { x: 2, y: 62, w: 34, h: 34 } },
      { id: "weather", label: "the big number", area: { x: 52, y: 63, w: 47, h: 21 } },
    ],
  },
  {
    id: "sc-ap-ride",
    title: "A ride followed live, its figures over the road",
    small: addressOf(scApRideSmall),
    medium: addressOf(scApRideMedium),
    large: addressOf(scApRideLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "photo", label: "the photo as the whole page", area: { x: 20, y: 4, w: 60, h: 80 } },
      { id: "bars", label: "green bars turning orange", area: { x: 1, y: 86, w: 98, h: 14 } },
      { id: "figures", label: "the thin figures", area: { x: 77, y: 34, w: 23, h: 27 } },
    ],
  },
  {
    id: "sc-ap-court",
    title: "A padel club's day, in pale green and one dark photo",
    small: addressOf(scApCourtSmall),
    medium: addressOf(scApCourtMedium),
    large: addressOf(scApCourtLarge),
    width: 1200,
    height: 800,
    keep: [
      { id: "photo", label: "the dark photo among the cards", area: { x: 6, y: 11, w: 25, h: 86 } },
      { id: "hours", label: "the grid of the hours", area: { x: 32, y: 47, w: 43, h: 24 } },
      { id: "green", label: "the deep green", swatch: "#1f5a42" },
      { id: "space", label: "the calm of it", area: { x: 30, y: 8, w: 68, h: 88 } },
    ],
  },
  {
    id: "sc-id-flow",
    title: "A sign-up drawn by hand, screen after screen",
    small: addressOf(scIdFlowSmall),
    medium: addressOf(scIdFlowMedium),
    large: addressOf(scIdFlowLarge),
    width: 1200,
    height: 1200,
    keep: [
      { id: "hand", label: "the hand in the lines", area: { x: 1, y: 1, w: 42, h: 20 } },
      { id: "flow", label: "the screens joined by arrows", area: { x: 1, y: 19, w: 98, h: 62 } },
      { id: "violet", label: "the violet", swatch: "#7a0fff" },
      { id: "faces", label: "the drawn faces", area: { x: 2, y: 84, w: 40, h: 15 } },
    ],
  },
  {
    id: "sc-id-notes",
    title: "Ideas on paper notes, one of them circled",
    small: addressOf(scIdNotesSmall),
    medium: addressOf(scIdNotesMedium),
    large: addressOf(scIdNotesLarge),
    width: 1080,
    height: 1080,
    keep: [
      { id: "notes", label: "the paper notes", area: { x: 5, y: 12, w: 90, h: 68 } },
      { id: "hand", label: "the handwriting", area: { x: 38, y: 13, w: 28, h: 17 } },
      { id: "pastels", label: "the pastel colours", area: { x: 4, y: 14, w: 90, h: 30 } },
      { id: "circle", label: "the red circle", area: { x: 40, y: 51, w: 34, h: 35 } },
    ],
  },
];

/** One of each kind of work, under the first question (STA-03). */
export const STARTERS: readonly { kind: "site" | "app" | "brand" | "visual"; id: string }[] = [
  { kind: "site", id: "sc-si-bike" },
  { kind: "app", id: "sc-ap-music" },
  { kind: "brand", id: "sc-id-mood" },
  { kind: "visual", id: "gen-sneaker" },
];
