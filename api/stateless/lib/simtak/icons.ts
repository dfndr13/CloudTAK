/**
 * The pictures a unit or marker can have, from icon sets CloudTAK comes with. ATAK and other
 * TAK apps look them up by the same path. Also used by scripts/build.mjs, like timeline.ts.
 */
const D = '34ae1613-9645-4222-a9d2-e5f243dea2865/', I = 'db450cbe-2fec-47fb-bd2b-ba2db89b035e/Incident Management/';
/** `whole`: a picture with colors of its own. Any other is white and takes the color of the unit */
export type Icon = { label: string; path: string; whole?: true };
const white = (label: string, path: string): Icon => ({ label, path: `${D}${path}.png` });
const sign = (label: string, path: string): Icon => ({ label, path: `${I}${path}.png`, whole: true });

export const ICONS: Record<string, Icon> = {
    walking: white('Person walking', 'People/walk'),
    person: white('Person', 'People/Man'),
    woman: white('Woman', 'People/Woman'),
    hiker: white('Hiker', 'Hiking/hiker'),
    hikers: white('Search team', 'Hiking/hiking'),
    clerk: white('Person with papers', 'People/businessman'),
    officer: white('Officer', 'People/Police2'),
    worker: white('Worker', 'People/construction'),
    crowd: white('Crowd', 'People/Protesters'),
    injured: white('Person down', 'People/body'),
    cyclist: white('Cyclist', 'People/Bicyclist'),
    dog: white('Dog', 'Military/K9'),
    horse: white('Horse', 'Animals/horse'),
    camel: white('Camel', 'Animals/camel'),
    donkey: white('Donkey', 'Animals/donkey'),
    sheep: white('Sheep', 'Animals/sheep1'),
    cow: white('Cow', 'Animals/cow3'),
    paw: white('Animal', 'Animals/pawprint'),
    badge: white('Police badge', 'People/Police'),
    firetruck: white('Fire truck', 'Transportation/FireTruck'),
    ambulance: white('Ambulance', 'Transportation/Ambulance'),
    car: white('Car', 'Transportation/Car6'),
    pickup: white('Pickup', 'Transportation/PickupTruck'),
    truck: white('Truck', 'Transportation/Truck2'),
    bus: white('Bus', 'Transportation/TourBus'),
    schoolbus: white('School bus', 'Transportation/SchoolBus'),
    towtruck: white('Tow truck', 'Transportation/TowTruck'),
    motorcycle: white('Motorcycle', 'Transportation/Motorcycle'),
    train: white('Train', 'Transportation/Train'),
    boat: white('Boat', 'Transportation/FishingBoat'),
    ship: white('Ship', 'Transportation/Boat'),
    helicopter: white('Helicopter', 'Transportation/Helicopter'),
    drone: white('Drone', 'Military/UAV_quad'),
    star: white('Star', 'Hiking/star'),
    house: white('House', 'Buildings/house4'),
    barn: white('Barn', 'Buildings/farm2'),
    building: white('Building', 'Buildings/apartments2'),
    hospital: white('Hospital', 'Buildings/hospital'),
    church: white('Church', 'Buildings/church1'),
    castle: white('Castle', 'Buildings/castle'),
    town: white('Town', 'Buildings/rowhouse'),
    pyramid: white('Pyramids', 'Buildings/pyramid2'),
    firehouse: white('Fire station', 'Buildings/firehouse'),
    tent: white('Tent', 'Hiking/tent'),
    bridge: white('Bridge', 'Transportation/Bridge2'),
    signal: white('Traffic light', 'Transportation/RedLight'),
    signpost: white('Signpost', 'Transportation/Trailsign'),
    warning: white('Warning', 'Transportation/Warning'),
    keepout: white('Keep out', 'Transportation/DoNotEnter'),
    fire: sign('Fire', 'fire hazard'),
    crash: sign('Aircraft crash', 'aircraft crash'),
    blocked: sign('Road blocked', 'road blocked'),
    staging: sign('Staging area', 'staging area'),
    landing: sign('Landing zone', 'helicopter landing area'),
    triage: sign('Triage', 'medical triage area'),
    icp: sign('Command post', 'incident command post'),
    eoc: sign('EOC', 'emergency operations center'),
};
/** What markers that are not units have if nothing else was chosen */
export const MARKS: Record<string, string> = { fire: 'fire', flood: 'warning', zone: 'keepout', incident: 'warning' };
export const known = (icon: string | undefined): string => (icon && Object.hasOwn(ICONS, icon) ? icon : '');

/** What makes a TAK app show it: the picture, and its color */
export function tak(icon: string, color: string): { icon?: string; 'marker-color'?: string; 'marker-opacity'?: number } {
    if (!Object.hasOwn(ICONS, icon)) return {};
    return { icon: ICONS[icon].path, 'marker-color': ICONS[icon].whole ? '#ffffff' : color, 'marker-opacity': 1 };
}
