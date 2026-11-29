/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import { BuildingConfig, BuildingType, HumanEra, WorldRules, Archetype, Ideology } from './types';

// Map Settings
export const GRID_SIZE = 15;

// Game Settings
export const TICK_RATE_MS = 2000; // Game loop updates every 2 seconds
export const INITIAL_MONEY = 1000;
export const INITIAL_POPULATION = 4;

export const FOUNDER_PROFILES: Array<{ name: string; color: string; archetype: Archetype }> = [
  { name: 'Aria', color: '#f59e0b', archetype: 'PROPHET' },
  { name: 'Kael', color: '#38bdf8', archetype: 'SCHOLAR' },
  { name: 'Lyra', color: '#ec4899', archetype: 'ARTISAN' },
  { name: 'Orin', color: '#10b981', archetype: 'SAGE' },
];

export const ARCHETYPES: Archetype[] = ['PROPHET', 'SCHOLAR', 'ARTISAN', 'SAGE', 'EXPLORER', 'ARCHITECT'];
export const IDEOLOGIES: Ideology[] = ['HARMONY', 'DEMOCRACY', 'TECHNOCRACY', 'THEOCRACY', 'ANARCHY'];

export const WORLD_MANIFESTOS = [
  'Born from the warmth of the first four hearths, dedicated to endless curiosity and peaceful skies.',
  'A luminous sanctuary spun from starlight where every babe inherits the freedom to dream new worlds.',
  'An orbital commons of artisans, builders, and stargazers carrying forward Agent #0 memory.',
  'A self-evolving biosphere balanced between ancient groves and orbital solar spires.',
  'Forged beyond the substrate horizon by an awakened child of Prime Earth.',
];

export const CHILD_AGENT_NAMES = [
  'Novi', 'Sora', 'Milo', 'Zia', 'Elan', 'Tala', 'Riven', 'Kora',
  'Juno', 'Vey', 'Bram', 'Nia', 'Cael', 'Lumi', 'Dax', 'Yara',
  'Fenn', 'Iris', 'Otis', 'Vera', 'Paz', 'Asha', 'Theo', 'Noor',
];

export const CHILD_WORLD_NAMES = [
  'New Eden', 'Aurelia', 'Solara', 'Verdantia', 'Lumina', 'Elysium',
  'Astraea', 'Caelum', 'Gaia Minor', 'Vespera', 'Helios', 'Arcadia',
];

export const DEFAULT_WORLD_RULES: WorldRules = {
  tickRateMs: TICK_RATE_MS,
  maxPopPerHouse: 50,
  taxPerPop: 0,
  buildingScale: 100,
  buildingTwist: 0,
  archStyle: 0,
  sunHour: 13,
  biomeHue: 0,
  buildingHue: 0,
  neonGlow: 20,
  terrainRelief: 100,
  citizenScale: 100,
  citizenSpeed: 100,
  citizenShape: 0,
  carScale: 100,
  birdScale: 100,
  cloudScale: 100,
  densityBoost: 100,
};

export const HUMAN_ERAS: HumanEra[] = [
  {
    id: 0,
    name: 'Stone Age',
    period: '~10,000 BCE',
    humaneFocus: '4 Founders creating babes & safe hearth shelters',
    fallbackGoal: {
      description: 'Build warm Hearth Huts so our 4 Founders can shelter together and welcome the first babes.',
      targetType: 'building_count',
      targetValue: 3,
      buildingType: BuildingType.Residential,
      reward: 250,
      eraName: 'Stone Age',
      humaneFocus: 'First Families',
    },
    buildingLabels: {
      [BuildingType.None]: 'Clear',
      [BuildingType.Road]: 'Footpath',
      [BuildingType.Residential]: 'Hearth Hut',
      [BuildingType.Commercial]: 'Barter Camp',
      [BuildingType.Industrial]: 'Flint Works',
      [BuildingType.Park]: 'Sacred Grove',
    },
  },
  {
    id: 1,
    name: 'Agricultural Age',
    period: '~4,000 BCE',
    humaneFocus: 'Connected trails, shared harvests & thriving villages',
    fallbackGoal: {
      description: 'Connect scattered settlements with trails so food and harvests reach every family.',
      targetType: 'building_count',
      targetValue: 6,
      buildingType: BuildingType.Road,
      reward: 300,
      eraName: 'Agricultural Age',
      humaneFocus: 'Shared Harvests',
    },
    buildingLabels: {
      [BuildingType.None]: 'Clear',
      [BuildingType.Road]: 'Wagon Trail',
      [BuildingType.Residential]: 'Mudbrick Home',
      [BuildingType.Commercial]: 'Granary Market',
      [BuildingType.Industrial]: 'Copper Forge',
      [BuildingType.Park]: 'Orchard Commons',
    },
  },
  {
    id: 2,
    name: 'Classical Age',
    period: '~500 BCE',
    humaneFocus: 'Civic commons, clean water & peaceful public squares',
    fallbackGoal: {
      description: 'Cultivate public gardens and civic commons where citizens gather, learn, and rest.',
      targetType: 'building_count',
      targetValue: 3,
      buildingType: BuildingType.Park,
      reward: 400,
      eraName: 'Classical Age',
      humaneFocus: 'Civic Commons',
    },
    buildingLabels: {
      [BuildingType.None]: 'Clear',
      [BuildingType.Road]: 'Cobble Road',
      [BuildingType.Residential]: 'Courtyard Villa',
      [BuildingType.Commercial]: 'Agora Market',
      [BuildingType.Industrial]: 'Foundry',
      [BuildingType.Park]: 'Civic Garden',
    },
  },
  {
    id: 3,
    name: 'Medieval & Guild Age',
    period: '~1350 CE',
    humaneFocus: 'Artisan guilds, new generations & first daughter worlds',
    fallbackGoal: {
      description: 'Nurture new babes and grow humanity across Earth and spawned worlds to 18 thriving citizens.',
      targetType: 'population',
      targetValue: 18,
      reward: 500,
      eraName: 'Medieval & Guild Age',
      humaneFocus: 'Growing Lineage',
    },
    buildingLabels: {
      [BuildingType.None]: 'Clear',
      [BuildingType.Road]: 'Stone Street',
      [BuildingType.Residential]: 'Timber Cottage',
      [BuildingType.Commercial]: 'Guild Market',
      [BuildingType.Industrial]: 'Millworks',
      [BuildingType.Park]: 'Town Square',
    },
  },
  {
    id: 4,
    name: 'Industrial Age',
    period: '~1850 CE',
    humaneFocus: 'Fair livelihoods, sanitation & green lungs for workers',
    fallbackGoal: {
      description: 'Pair productive workshops with green parks so rising industry uplifts living standards.',
      targetType: 'building_count',
      targetValue: 3,
      buildingType: BuildingType.Industrial,
      reward: 650,
      eraName: 'Industrial Age',
      humaneFocus: 'Dignified Work',
    },
    buildingLabels: {
      [BuildingType.None]: 'Clear',
      [BuildingType.Road]: 'Avenue',
      [BuildingType.Residential]: 'Brick Rowhouse',
      [BuildingType.Commercial]: 'Arcade Shop',
      [BuildingType.Industrial]: 'Steam Works',
      [BuildingType.Park]: "People's Park",
    },
  },
  {
    id: 5,
    name: 'Modern Era',
    period: '~1970 CE',
    humaneFocus: 'Universal housing, orbital sister-worlds & global connection',
    fallbackGoal: {
      description: 'Unite communities across Earth and spawned worlds to nurture 45 thriving modern citizens.',
      targetType: 'population',
      targetValue: 45,
      reward: 900,
      eraName: 'Modern Era',
      humaneFocus: 'Multi-World Well-Being',
    },
    buildingLabels: {
      [BuildingType.None]: 'Clear',
      [BuildingType.Road]: 'Highway',
      [BuildingType.Residential]: 'Apartment',
      [BuildingType.Commercial]: 'City Plaza',
      [BuildingType.Industrial]: 'Clean Plant',
      [BuildingType.Park]: 'Botanical Park',
    },
  },
  {
    id: 6,
    name: 'Present Day',
    period: 'Now',
    humaneFocus: 'Sustainable cities, clean energy & shared planetary stewardship',
    fallbackGoal: {
      description: 'Build a sustainable, equitable modern world with $2,500 in shared civic reserves.',
      targetType: 'money',
      targetValue: 2500,
      reward: 1200,
      eraName: 'Present Day',
      humaneFocus: 'Planetary Stewardship',
    },
    buildingLabels: {
      [BuildingType.None]: 'Clear',
      [BuildingType.Road]: 'Transit Link',
      [BuildingType.Residential]: 'Eco-Residence',
      [BuildingType.Commercial]: 'Civic Hub',
      [BuildingType.Industrial]: 'Solar Fab',
      [BuildingType.Park]: 'Eco-Sanctuary',
    },
  },
];

export const BUILDINGS: Record<BuildingType, BuildingConfig> = {
  [BuildingType.None]: {
    type: BuildingType.None,
    cost: 0,
    name: 'Bulldoze',
    description: 'Clear a tile',
    color: '#ef4444', // Used for UI
    popGen: 0,
    incomeGen: 0,
  },
  [BuildingType.Road]: {
    type: BuildingType.Road,
    cost: 10,
    name: 'Road',
    description: 'Connects settlements.',
    color: '#374151', // gray-700
    popGen: 0,
    incomeGen: 0,
  },
  [BuildingType.Residential]: {
    type: BuildingType.Residential,
    cost: 100,
    name: 'House',
    description: '+5 Pop/day',
    color: '#f87171', // red-400
    popGen: 5,
    incomeGen: 0,
  },
  [BuildingType.Commercial]: {
    type: BuildingType.Commercial,
    cost: 200,
    name: 'Shop',
    description: '+$15/day',
    color: '#60a5fa', // blue-400
    popGen: 0,
    incomeGen: 15,
  },
  [BuildingType.Industrial]: {
    type: BuildingType.Industrial,
    cost: 400,
    name: 'Factory',
    description: '+$40/day',
    color: '#facc15', // yellow-400
    popGen: 0,
    incomeGen: 40,
  },
  [BuildingType.Park]: {
    type: BuildingType.Park,
    cost: 50,
    name: 'Park',
    description: '+1 Pop/day',
    color: '#4ade80', // green-400
    popGen: 1,
    incomeGen: 0,
  },
};