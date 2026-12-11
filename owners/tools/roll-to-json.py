#!/usr/bin/env python3
"""Turn an assessor roll / residential inventory export (CSV, or XLSX with openpyxl) into owners/data/local-parcels.json.

Usage: python3 roll-to-json.py ROLL.csv [County] > ../data/local-parcels.json
Matches common NYS RPS column names loosely (case and punctuation ignored). Owner names and mailing addresses are dropped.
"""
import csv, json, re, sys

def key(h): return re.sub(r'[^a-z0-9]', '', str(h or '').lower())
WANT = {  # output field: accepted column names (normalized)
 'num': ['locstnbr', 'parcellocationstreetnumber', 'streetnumber', 'locnbr', 'housenumber', 'parceladdrnbr'],
 'street': ['locstname', 'parcellocationstreetname', 'streetname', 'locstreet', 'parceladdrstreet'],
 'addr': ['parceladdr', 'propertylocation', 'location', 'parceladdress', 'situsaddress'],
 'muni': ['municipalityname', 'muniname', 'town', 'city', 'loccity', 'municipality'],
 'beds': ['nbrbedrooms', 'bedrooms', 'beds'],
 'baths': ['nbrfullbaths', 'fullbaths', 'baths'],
 'sqft': ['sqftlivingarea', 'sqftliving', 'livingarea', 'sfla', 'sqft'],
 'yr': ['yrbuilt', 'yearbuilt', 'actualyearbuilt'],
 'cls': ['propclass', 'propertyclass', 'class'],
 'pid': ['printkey', 'sbl', 'swisprintkeyid', 'taxmapnumber', 'parcelid'],
}
def rows(path):
    if path.lower().endswith(('.xlsx', '.xlsm')):
        import openpyxl
        ws = openpyxl.load_workbook(path, read_only=True, data_only=True).active
        it = ws.iter_rows(values_only=True); hdr = next(it)
        for r in it: yield dict(zip(hdr, r))
    else:
        with open(path, newline='', encoding='utf-8-sig', errors='replace') as f:
            yield from csv.DictReader(f)
def norm(a): return re.sub(r'\s+', ' ', re.sub(r'\b(ny|new york|usa|\d{5})\b', '', re.sub(r'[.,#]', ' ', a.lower()))
    .replace('street', 'st').replace('avenue', 'ave').replace('road', 'rd').replace('drive', 'dr').replace('lane', 'ln')).strip()

path, county = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else 'Cattaraugus')
out, cols = [], None
for r in rows(path):
    if cols is None:
        k = {key(h): h for h in r}
        cols = {f: next((k[c] for c in cs if c in k), None) for f, cs in WANT.items()}
        print('columns used:', {f: c for f, c in cols.items() if c}, file=sys.stderr)
    g = lambda f: (str(r.get(cols[f]) or '').strip() if cols[f] else '')
    a = g('addr') or ' '.join(x for x in (g('num'), g('street')) if x)
    if not a: continue
    if g('muni') and g('muni').lower() not in a.lower(): a += ' ' + g('muni')
    out.append({'a': norm(a), 'beds': g('beds'), 'baths': g('baths'), 'sqft': g('sqft'), 'yr': g('yr'), 'cls': g('cls'), 'pid': g('pid'), 'county': county})
print('parcels:', len(out), file=sys.stderr)
json.dump(out, sys.stdout, separators=(',', ':'))
