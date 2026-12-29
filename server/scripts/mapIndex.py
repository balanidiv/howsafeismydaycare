"""Rebuild the server-only geographic index from public data. Run from server/."""
import hashlib
import io
import json
import re
from pathlib import Path
from urllib.parse import urlencode
from urllib.request import urlopen
from zipfile import ZipFile

GAZ = 'https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/'
PROVIDERS = ('https://services7.arcgis.com/72dKV4e4HAvt2K41/arcgis/rest/services/'
             'Providers_DayCare_Tue_Dec_30_11_18_17_CST_2025/FeatureServer/0/query?')


def point(lon, lat):
    lon, lat = round(float(lon), 3), round(float(lat), 3)
    if -106.7 <= lon <= -93.45 and 25.8 <= lat <= 36.51:
        return [lon, lat]


def index():
    archive = ZipFile(io.BytesIO(urlopen(GAZ+'2024_Gaz_zcta_national.zip', timeout=45).read()))
    areas = {}
    for line in archive.read(archive.namelist()[0]).decode().splitlines()[1:]:
        code, *_, lat, lon = line.split()
        if code.startswith(('75','76','77','78','79','885','798','799','733')) and point(lon,lat):
            areas[code] = point(lon,lat)
    places = urlopen(GAZ+'2024_gaz_place_48.txt', timeout=30).read().decode()
    cities = {}
    for line in places.splitlines()[1:]:
        _, _, _, name, *_, lat, lon = line.strip().split('\t')
        cities[name.rsplit(' ',1)[0].upper()] = point(lon, lat)

    # Only store a match key and rounded point. An address change invalidates the match.
    sites = {}
    offset = 0
    while True:
        query = urlencode(dict(outFields='Operation__,Address,Zip,Type', outSR=4326, where='1=1',
                               orderByFields='ObjectId', resultOffset=offset, resultRecordCount=1000, f='json'))
        page = json.load(urlopen(PROVIDERS+query, timeout=45))
        for row in page['features']:
            a, p = row['attributes'], row.get('geometry')
            if not p or 'center' not in str(a['Type']).lower() or not a['Address']:
                continue
            street = re.sub('[^A-Z0-9]', '', a['Address'].upper())
            key = f"{a['Operation__']}|{str(a['Zip'])[:5]}|{street}"
            xy = point(p['x'], p['y'])
            if xy:
                sites[hashlib.sha256(key.encode()).hexdigest()[:20]] = xy
        offset += len(page['features'])
        if not page.get('exceededTransferLimit'):
            break
    if len(sites) < 7000 or len(areas) < 1500 or len(cities) < 1000:
        raise ValueError((len(sites),len(areas),len(cities)))
    return dict(sites=sites, areas=areas, cities=cities)


if __name__ == '__main__':
    data = index()
    print({k:len(v) for k,v in data.items()})
    Path('src/map-index.json').write_text(json.dumps(data, sort_keys=True, separators=(',', ':'))+'\n')
