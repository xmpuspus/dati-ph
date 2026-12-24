import { startsWithLandsat, taken } from "../lib/captions";
import { longDate } from "../lib/dates";
import { WIN_KM } from "../lib/game";
import type { Place } from "../types";
import { CebuAndTacloban } from "./CebuAndTacloban";

const USGS = "https://www.usgs.gov/centers/eros/science/usgs-eros-archive-declassified-data-declassified-satellite-imagery-3";

type Props = { places: Place[]; go: (to: string) => void };

export function About({ places, go }: Props) {
  return (
    <main className="about">
      <h1>Most of the old photos came from a US spy satellite</h1>
      <p>
        "Dati" is Tagalog for "before". From 1971 to 1984, the KH-9 HEXAGON satellites photographed the world on film. The
        film fell back to Earth in capsules. The United States released the photos in 2011, and{" "}
        <a href={USGS}>the US Geological Survey</a> publishes them.
      </p>
      <p>
        This site uses the free previews. One pixel covers about 10 metres, so you can see a runway but not a house. The
        full film shows much more detail, and most of it is not scanned yet.
      </p>

      <h2>Cebu and Tacloban start with Landsat pictures from 1973</h2>
      <p>
        {places.filter((p) => !startsWithLandsat(p)).length} places with a story use spy photos. In the Visayas, the free
        previews of those photos are blank. So <CebuAndTacloban go={go} /> use pictures that the Landsat 1 satellite took in
        January 1973.
      </p>
      <p>
        One pixel of these pictures covers about 60 to 80 metres, so streets do not show. The camera saw no blue light. We
        mix its green, red and infrared pictures so that plants look green and water looks dark.
      </p>

      <h2>Each spy photo is lined up with a modern map by its own features</h2>
      <p>
        The camera swung from side to side, so each photo is a long, bent strip. The archive gives rough corner positions
        that can be kilometres off. We find hundreds of features that appear in both the old photo and a Landsat picture,
        such as ridges and roads. Then we bend the strip until those features line up. The two Landsat pictures from 1973
        come from the archive with their position, so we do not bend them.
      </p>
      <p>
        The table shows how far apart the old picture and a picture from 2000 to 2003 still are. We did not use that picture
        to line them up. We can measure the gap only where the ground still looks alike, and never on open water. The last
        column shows how much of each picture lies within 1.5 km of a measured spot. For Cebu and Mactan, which shows a wider
        area, that distance is 3 km.
      </p>
      <table>
        <thead>
          <tr>
            <th scope="col">Place</th>
            <th scope="col">Old picture</th>
            <th scope="col">Typical gap</th>
            <th scope="col">Checked area</th>
          </tr>
        </thead>
        <tbody>
          {places.map((p) => (
            <tr key={p.id}>
              <th scope="row">{p.name}</th>
              <td>{startsWithLandsat(p) ? taken("landsat", p.stops[0]!.date) : longDate(p.stops[0]!.date)}</td>
              <td>{p.check_2001 ? `${p.check_2001.median_m} m` : "Not measured"}</td>
              <td>{p.check_2001 ? `${Math.round(p.check_2001.near_share * 100)}%` : "None"}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <h2>The pictures show single days, not causes</h2>
      <ul>
        <li>Tides, floods and seasons change what looks like land.</li>
        <li>The spy photos are black and white. We raised their contrast and smoothed the bands that the scanner left.</li>
        <li>Where a cloud hid the ground, we used another photo from the same day if it saw the ground.</li>
        <li>In the colour satellite pictures, we lighten dark land and correct a purple cast.</li>
        <li>Pictures from 1988 to 2003 are three times coarser than the newest ones.</li>
        <li>A change you see here does not show who or what caused it.</li>
      </ul>

      <h2>The map shows the places that passed a position check</h2>
      <p>
        We tried every town and landmark with a clear old photo. For each one, we compared parts of the old photo with a
        Landsat picture at the same coordinates. A place is on the map if at least three parts agree on the position and
        the typical error is 100 metres or less. In steep mountains, parts of a photo can be farther off.
      </p>
      <p>
        The map does not show the Visayas, because the archive's few previews of spy photos of that area are blank. Clouds
        hide many towns elsewhere. The Mindanao photos look softer, because they come from wider and coarser strips.
      </p>

      <h2>The game shows one photo from the map each day</h2>
      <p>
        Every visitor gets the same photo. After the last photo, the set starts again. A guess within {WIN_KM} km of the
        centre wins. The map page hides the place of the day until midnight in Manila.
      </p>

      <h2>The site keeps your guesses on your device</h2>
      <p>It has no account, no ads and no tracking. Your browser stores your guesses, and they do not leave it.</p>

      <h2>Credits</h2>
      <ul>
        <li>Spy photos: US Geological Survey, Declassified Satellite Imagery 3, public domain.</li>
        <li>Landsat: US Geological Survey, public domain, through Microsoft Planetary Computer.</li>
        <li>Newest pictures: contains modified Copernicus Sentinel data 2025 and 2026.</li>
        <li>
          Place names: <a href="https://www.geonames.org">GeoNames</a>, CC BY 4.0. Map outline: Natural Earth, public
          domain.
        </li>
        <li>Fonts: B612 and Covered By Your Grace, SIL Open Font License.</li>
      </ul>
    </main>
  );
}
