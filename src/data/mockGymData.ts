import { Acceso, Pago, Socio } from '../types/gym';
import { addDaysISO, getTodayISO } from '../utils/dates';

const FIRST_NAMES = [
  'Mateo', 'Valentina', 'Santiago', 'Lucía', 'Tomás', 'Camila', 'Nicolás', 'Sofía',
  'Martín', 'Julieta', 'Agustín', 'Micaela', 'Franco', 'Florencia', 'Lucas', 'Paula',
  'Joaquín', 'Antonella', 'Facundo', 'Candela', 'Bautista', 'Romina', 'Ignacio', 'Carolina',
  'Ezequiel', 'Nadia', 'Federico', 'Macarena', 'Ramiro', 'Rocío', 'Gabriel', 'Melina',
  'Matías', 'Agustina', 'Leandro', 'Victoria', 'Sebastián', 'Belén', 'Lautaro', 'Solange',
];

const LAST_NAMES = [
  'Gómez', 'Rodríguez', 'Fernández', 'López', 'Martínez', 'González', 'Pérez', 'Sánchez',
  'Romero', 'Sosa', 'Torres', 'Álvarez', 'Ruiz', 'Ramírez', 'Flores', 'Acosta',
  'Benítez', 'Medina', 'Herrera', 'Suárez', 'Aguirre', 'Castro', 'Molina', 'Pereyra',
  'Rojas', 'Ortiz', 'Silva', 'Giménez', 'Vega', 'Cabrera',
];

function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

export function createMockGymData(): {
  socios: Socio[];
  pagos: Pago[];
  accesos: Acceso[];
} {
  const today = getTodayISO();
  const rand = seededRandom(202611);
  const socios: Socio[] = [];
  const pagos: Pago[] = [];
  const accesos: Acceso[] = [];

  // Featured deterministic members for immediate Control de Acceso / Carnet testing
  const featured: Array<{
    nombre: string;
    telefono: string;
    dni: string;
    emergenciaNombre: string;
    emergenciaTelefono: string;
    offsetDays: number;
    token: string;
  }> = [
    {
      nombre: 'Lucas Fernández',
      telefono: '5491155443321',
      dni: '34567890',
      emergenciaNombre: 'María - Madre',
      emergenciaTelefono: '1155554444',
      offsetDays: 24,
      token: 'nitrix-lucas-activo',
    },
    {
      nombre: 'Camila Rodríguez',
      telefono: '5491166332210',
      dni: '38112233',
      emergenciaNombre: 'Jorge - Padre',
      emergenciaTelefono: '1166778899',
      offsetDays: 2,
      token: 'nitrix-camila-vence',
    },
    {
      nombre: 'Martín Acosta',
      telefono: '5491144778899',
      dni: '31998877',
      emergenciaNombre: 'Laura - Pareja',
      emergenciaTelefono: '1144223344',
      offsetDays: -5,
      token: 'nitrix-martin-vencido',
    },
    {
      nombre: 'Sofía Pereyra',
      telefono: '5491133889900',
      dni: '40223344',
      emergenciaNombre: 'Claudia - Hermana',
      emergenciaTelefono: '1133990011',
      offsetDays: -42,
      token: 'nitrix-sofia-inactiva',
    },
    {
      nombre: 'Mateo Benítez',
      telefono: '5491122994455',
      dni: '37445566',
      emergenciaNombre: 'Roberto - Padre',
      emergenciaTelefono: '1122887766',
      offsetDays: 18,
      token: 'nitrix-mateo-activo',
    },
  ];

  featured.forEach((f, idx) => {
    const id = `socio-featured-${idx + 1}`;
    const createdAt = new Date(Date.now() - (45 + idx * 10) * 86400000).toISOString();
    socios.push({
      id,
      nombre: f.nombre,
      telefono: f.telefono,
      dni: f.dni,
      contacto_emergencia_nombre: f.emergenciaNombre,
      contacto_emergencia_telefono: f.emergenciaTelefono,
      fecha_vencimiento: addDaysISO(today, f.offsetDays),
      qr_token: f.token,
      created_at: createdAt,
    });
  });

  // Generate 475 more members (~480 total realistic medium gym size)
  const totalGenerated = 475;
  for (let i = 0; i < totalGenerated; i++) {
    const first = FIRST_NAMES[Math.floor(rand() * FIRST_NAMES.length)];
    const last = LAST_NAMES[Math.floor(rand() * LAST_NAMES.length)];
    const nombre = `${first} ${last}`;
    const area = rand() > 0.2 ? '11' : '351';
    const num = String(Math.floor(30000000 + rand() * 69999999));
    const telefono = `549${area}${num}`;

    // Realistic distribution:
    // ~72% active (4..30 days)
    // ~6% expiring soon (1..3 days)
    // ~11% recent overdue (1..15 days)
    // ~11% inactive (>15 days overdue)
    const bucket = rand();
    let offsetDays: number;
    if (bucket < 0.72) {
      offsetDays = Math.floor(4 + rand() * 27);
    } else if (bucket < 0.78) {
      offsetDays = Math.floor(1 + rand() * 3);
    } else if (bucket < 0.89) {
      offsetDays = -Math.floor(1 + rand() * 15);
    } else {
      offsetDays = -Math.floor(16 + rand() * 85);
    }

    const id = `socio-${String(i + 1).padStart(3, '0')}`;
    const tokenHex = `${(100000 + i * 7919).toString(16)}f9a${(100 + (i % 900)).toString(16)}`;
    const createdAt = new Date(Date.now() - Math.floor(10 + rand() * 320) * 86400000).toISOString();

    const operatorName = i % 3 === 0 ? 'Carlos' : 'Sofía';
    socios.push({
      id,
      nombre,
      telefono,
      fecha_vencimiento: addDaysISO(today, offsetDays),
      qr_token: `nx-${tokenHex}`,
      creado_por: operatorName,
      created_at: createdAt,
    });
  }

  // Generate today's payments (11 payments) + earlier days in current month / last 7 days
  const now = new Date();
  let pagoSeq = 1;

  for (let p = 0; p < 11; p++) {
    const s = socios[(p * 7) % socios.length];
    const hourOffset = Math.max(0, Math.min(now.getHours(), 8 + p));
    const payDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hourOffset, (p * 13) % 59, 0);
    if (payDate.getTime() > now.getTime()) {
      payDate.setTime(now.getTime() - (p + 1) * 900000);
    }
    pagos.push({
      id: `pago-hoy-${p + 1}`,
      socio_id: s.id,
      monto: p === 4 ? 28000 : p === 8 ? 35000 : 31000,
      metodo: p % 3 === 0 ? 'Efectivo' : 'Transferencia',
      fecha_pago: payDate.toISOString(),
      registrado_por: p % 3 === 0 ? 'Carlos' : 'Sofía',
    });
  }

  // Seed up to 26 days back (covering both current month & last 7 days)
  const daysToSeed = Math.max(14, now.getDate() - 1);
  for (let dayBack = 1; dayBack <= daysToSeed; dayBack++) {
    const targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayBack);
    const dailyPayments = 7 + Math.floor(rand() * 8);
    for (let k = 0; k < dailyPayments; k++) {
      const s = socios[Math.floor(rand() * socios.length)];
      const hour = 8 + Math.floor(rand() * 13);
      const min = Math.floor(rand() * 60);
      const ts = new Date(
        targetDate.getFullYear(),
        targetDate.getMonth(),
        targetDate.getDate(),
        hour,
        min,
        0
      ).toISOString();
      const amountVariant = rand() < 0.14 ? 27000 : rand() < 0.1 ? 35000 : 31000;
      pagos.push({
        id: `pago-hist-${pagoSeq++}`,
        socio_id: s.id,
        monto: amountVariant,
        metodo: rand() < 0.36 ? 'Efectivo' : 'Transferencia',
        fecha_pago: ts,
        registrado_por: k % 3 === 0 ? 'Carlos' : 'Sofía',
      });
    }
  }

  pagos.sort((a, b) => b.fecha_pago.localeCompare(a.fecha_pago));

  // Realistic gym hour weights (06:00 to 22:00)
  const hourWeights: Array<[number, number]> = [
    [6, 3], [7, 8], [8, 14], [9, 16], [10, 11], [11, 7],
    [12, 6], [13, 5], [14, 6], [15, 8], [16, 11], [17, 17],
    [18, 26], [19, 31], [20, 27], [21, 15], [22, 5],
  ];

  const activeSocios = socios.filter((s) => s.fecha_vencimiento >= today);
  const expiredSocios = socios.filter((s) => s.fecha_vencimiento < today);

  let accessCounter = 1;
  for (let dayBack = 6; dayBack >= 0; dayBack--) {
    const baseDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayBack);
    for (const [hour, weight] of hourWeights) {
      if (dayBack === 0 && hour > now.getHours()) continue;

      const countForHour = Math.max(1, Math.round(weight * (0.45 + rand() * 0.45)));
      for (let k = 0; k < countForHour; k++) {
        const minute = Math.floor(rand() * 60);
        if (dayBack === 0 && hour === now.getHours() && minute > now.getMinutes()) continue;

        const isDenied = rand() < 0.06;
        const picked = isDenied
          ? expiredSocios[Math.floor(rand() * expiredSocios.length)]
          : activeSocios[Math.floor(rand() * activeSocios.length)];
        if (!picked) continue;

        const ts = new Date(
          baseDate.getFullYear(),
          baseDate.getMonth(),
          baseDate.getDate(),
          hour,
          minute,
          Math.floor(rand() * 60)
        ).toISOString();

        accesos.push({
          id: `acc-${accessCounter++}`,
          socio_id: picked.id,
          socio_nombre: picked.nombre,
          qr_token: picked.qr_token,
          permitido: !isDenied,
          motivo: isDenied ? 'Cuota vencida' : 'Pase activo',
          fecha_acceso: ts,
        });
      }
    }
  }

  accesos.sort((a, b) => b.fecha_acceso.localeCompare(a.fecha_acceso));

  return { socios, pagos, accesos };
}
