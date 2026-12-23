"""Generate offline time and frame references with pyerfa 2.0.1.4 and numpy 1.26.4."""
import json
from datetime import datetime
from pathlib import Path

import erfa
import numpy as np

directory = Path(__file__).parent
dates = json.loads((directory / "vectors.json").read_text())["clocks"]
r = np.array([7000., -1200., 2300.])
v = np.array([1.25, 6.8, -2.1])
omega = np.array([0., 0., 7.292115146706979e-5])


def transform(matrix, rotating=False):
    p, velocity = matrix @ r, matrix @ v
    if rotating:
        velocity -= np.cross(omega, p)
    return [p.tolist(), velocity.tolist()]


def reference(iso):
    d = datetime.fromisoformat(iso)
    utc = erfa.dtf2d("UTC", d.year, d.month, d.day, d.hour, d.minute, d.second + d.microsecond / 1e6)
    tai = erfa.utctai(*utc)
    tt = erfa.taitt(*tai)
    # OOTK uses uniform 86400 s civil days. ERFA UTC quasi-JD stretches leap days.
    ut = erfa.utcut1(*utc, 0.)
    gmst = erfa.gmst82(*ut)
    # Include the IAU 1994 complementary terms for TEME and terrestrial rotation.
    tod = erfa.pnm80(*tt)
    teme = erfa.rz(erfa.eqeq94(*tt), tod.copy())
    fixed = erfa.rz(gmst + erfa.eqeq94(*tt), tod.copy())
    return dict(iso=iso, jd=sum(ut), taiJD=sum(tai), ttJD=sum(tt),
                tdbTT=erfa.dtdb(*tt, ut[1] % 1, 0., 0., 0.), gmst=gmst,
                teme=transform(teme), fixed=transform(fixed, True))


rows = [reference(iso) for iso, _ in dates]
with (directory / "erfa.json").open("w", newline="\n") as out:
    out.write("[\n  " + ",\n  ".join(json.dumps(row, allow_nan=False) for row in rows) + "\n]\n")


# Separate sensitivity check. IERS 20 C04 at UTC midnight, astropy-iers-data
# 0.2024.6.3.0.31.14, eopc04.1962-now columns MJD, x, y, UT1-UTC, dX, dY, LOD.
orientation = []
for mjd, xp, yp, dut1, dx, dy, lod in [
    (57754, .080549, .263128, .5912870, .000120, -.000168, .0009962),
    (58580, .051831, .391315, -.1263186, .000146, -.000189, .0012749),
]:
    utc = (2400000.5, float(mjd))
    tt = erfa.taitt(*erfa.utctai(*utc))
    x, y, s = erfa.xys06a(*tt)
    bias = erfa.bp00(*tt)[0]
    scale = erfa.DAS2R

    def modern(dt=0., pole=False, cip=False, length=0.):
        c2i = erfa.c2ixys(x + cip * dx * scale, y + cip * dy * scale, s)
        polar = erfa.pom00(pole * xp * scale, pole * yp * scale, erfa.sp00(*tt))
        spin = erfa.era00(*erfa.utcut1(*utc, dt))
        q = erfa.c2tcio(c2i, spin, polar) @ bias.T
        p = q @ r
        return np.array([p, q @ v - np.cross(polar @ omega * (1 - length / 86400), p)])

    base = next(row for row in rows if row["jd"] == sum(utc))
    # Match the OOTK equinox chain, with s' and slow axis rates omitted.
    for dt, px, py in [(dut1, 0., 0.), (0., xp, 0.), (0., 0., yp),
                       (0., xp, yp), (dut1, xp, yp)]:
        gmst = erfa.gmst82(*erfa.utcut1(*utc, dt))
        pef = erfa.rz(gmst + erfa.eqeq94(*tt), erfa.pnm80(*tt))
        pole = erfa.pom00(px * scale, py * scale, 0.)
        fixed = [(pole @ vec).tolist() for vec in transform(pef, True)]
        orientation.append(dict(iso=base["iso"], dut1Seconds=dt, xpArcsec=px,
                                ypArcsec=py, gmst=gmst, fixed=fixed))

    previous = np.array(base["fixed"])
    for name, state in [("IAU06/00A", modern()), ("UT1", modern(dut1)),
                        ("pole", modern(dut1, True)), ("CIP", modern(dut1, True, True)),
                        ("LOD", modern(dut1, True, True, lod))]:
        print(mjd, name, "increment (m, m/s)", np.linalg.norm(state - previous, axis=1) * 1000)
        previous = state

with (directory / "orientation.json").open("w", newline="\n") as out:
    out.write("[\n  " + ",\n  ".join(json.dumps(row, allow_nan=False) for row in orientation) + "\n]\n")
