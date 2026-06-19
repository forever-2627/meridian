import { GeoError, require_ } from '../core/errors.js';
import { latLng, type LatLng } from '../geodesy/types.js';

/** Decimal places kept by the encoder. Five quantises latitude to about a metre. */
export const DEFAULT_POLYLINE_PRECISION = 5;

function scaleFor(precision: number): number {
  // Six is the ceiling because the codec works in 32-bit integers: a longitude
  // of 180 degrees at seven places scales to 1.8e9, and its zigzag overflows.
  require_(
    Number.isInteger(precision) && precision >= 0 && precision <= 6,
    'MALFORMED_INPUT',
    'precision must be a whole number of decimal places between 0 and 6',
    { precision },
  );
  return 10 ** precision;
}

/**
 * Write one scaled integer difference.
 *
 * Zigzag first, so that a small negative difference costs as little as a small
 * positive one, then five bits at a time with the continuation bit set on every
 * group but the last, then 63 added to land in printable ASCII.
 */
function writeValue(value: number, out: string[]): void {
  let encoded = value < 0 ? ~(value << 1) : value << 1;
  while (encoded >= 0x20) {
    out.push(String.fromCharCode((0x20 | (encoded & 0x1f)) + 63));
    encoded >>>= 5;
  }
  out.push(String.fromCharCode(encoded + 63));
}

/**
 * Encode a list of positions as a polyline string.
 *
 * Each coordinate is rounded to the requested precision *before* the difference
 * from the previous one is taken. Rounding the difference instead lets the
 * error accumulate along the line; rounding the coordinate keeps every decoded
 * value within half a unit of the original however many points there are.
 */
export function encodePolyline(
  points: readonly LatLng[],
  precision: number = DEFAULT_POLYLINE_PRECISION,
): string {
  const scale = scaleFor(precision);
  const out: string[] = [];
  let previousLat = 0;
  let previousLon = 0;
  for (const point of points) {
    require_(
      Number.isFinite(point.lat) && Number.isFinite(point.lon),
      'MALFORMED_INPUT',
      'coordinates must be finite',
      { lat: point.lat, lon: point.lon },
    );
    const lat = Math.round(point.lat * scale);
    const lon = Math.round(point.lon * scale);
    writeValue(lat - previousLat, out);
    writeValue(lon - previousLon, out);
    previousLat = lat;
    previousLon = lon;
  }
  return out.join('');
}

/**
 * Decode a polyline string.
 *
 * The precision must be the one the string was written with. There is nothing
 * in the string that says, and decoding at five what was written at six comes
 * back scaled by ten — which is exactly why the latitude and longitude ranges
 * are checked here even though the format does not require it.
 */
export function decodePolyline(
  encoded: string,
  precision: number = DEFAULT_POLYLINE_PRECISION,
): LatLng[] {
  const scale = scaleFor(precision);
  const values: number[] = [];
  let index = 0;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte = 0;
    let consumed = 0;
    do {
      if (index >= encoded.length) {
        throw new GeoError('MALFORMED_INPUT', 'polyline ended in the middle of a value', {
          at: index,
        });
      }
      byte = (encoded.charCodeAt(index) as number) - 63;
      index += 1;
      consumed += 1;
      if (byte < 0 || byte > 0x3f) {
        throw new GeoError(
          'MALFORMED_INPUT',
          'polyline contains a character outside the alphabet',
          {
            at: index - 1,
            character: encoded[index - 1],
          },
        );
      }
      result |= (byte & 0x1f) << shift;
      shift += 5;
      if (consumed > 6) {
        throw new GeoError('MALFORMED_INPUT', 'polyline value is too long to be a coordinate', {
          at: index - 1,
        });
      }
    } while (byte >= 0x20);
    values.push(result & 1 ? ~(result >> 1) : result >> 1);
  }

  require_(
    values.length % 2 === 0,
    'MALFORMED_INPUT',
    'polyline has a latitude with no longitude',
    {
      values: values.length,
    },
  );

  const points: LatLng[] = [];
  let lat = 0;
  let lon = 0;
  for (let i = 0; i < values.length; i += 2) {
    lat += values[i] as number;
    lon += values[i + 1] as number;
    const latitude = lat / scale;
    const longitude = lon / scale;
    if (latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
      throw new GeoError('MALFORMED_INPUT', 'polyline decoded to a position off the earth', {
        lat: latitude,
        lon: longitude,
        precision,
        hint: 'the string was probably written at a different precision',
      });
    }
    points.push(latLng(longitude, latitude));
  }
  return points;
}

/**
 * The largest error the codec can introduce at a precision, in degrees.
 *
 * Half a unit of the last decimal place, because each coordinate is rounded
 * independently rather than the differences being accumulated.
 */
export function polylineQuantisation(precision: number = DEFAULT_POLYLINE_PRECISION): number {
  return 0.5 / scaleFor(precision);
}

/** How many characters a single scaled difference costs. Useful for sizing a buffer. */
export function encodedValueLength(value: number): number {
  const zigzag = value < 0 ? ~(value << 1) : value << 1;
  let groups = 1;
  let rest = zigzag >>> 5;
  while (rest > 0) {
    groups += 1;
    rest >>>= 5;
  }
  return groups;
}
