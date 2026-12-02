# AGENTS.md — Nitrix (Control de Accesos y Gestión de Gimnasio)

## Arquitectura y Stack
- **Frontend:** React + Vite + TypeScript + Tailwind CSS (`src/`), desplegado en Vercel.
- **Backend / Datos:** Supabase (PostgreSQL con RLS, Auth, Storage y RPC `obtener_carnet_publico`), optimizado para plan gratuito y bajo consumo de Storage/egress.
- **Caché local:** `src/services/localCache.ts` solo para datos estructurados livianos; las imágenes y vistas previas van en memoria de sesión y Supabase Storage (nunca guardar `data:image/...` ni base64 pesado en `localStorage`).

## Reglas de Negocio Innegociables
1. **Marca e identidad:** El gimnasio se llama **Nitrix** (soporte de logo `/logo-nitrix.png` con fallback y configuración editable). No reintroducir referencias a "Forza Gym" ni botones de simulación en Control de Acceso.
2. **Cuota y vencimientos:** Usar un único campo de monto prellenado con el valor configurable del dueño (sin botones fijos de precios). Permitir editar `fecha_vencimiento` en altas y renovaciones.
3. **Alta / migración vs. cobro:** El modo de migración / alta sin cobro no debe generar registros de pago ni sumar a la caja del día. Prevenir duplicados por doble clic.
4. **Control de acceso:** Sin simuladores ni registro de salidas; solo contar ingresos permitidos del día. Detectar re-escaneo en el mismo día con aviso explícito y manejo claro de búsquedas con múltiples coincidencias.
5. **Campañas:** Enfocar campañas únicamente en reactivación de socios inactivos por WhatsApp (sin perseguir cuotas recién vencidas por mensaje).
6. **Respaldo legal:** Mantener accesible la Política de Privacidad (Ley N° 25.326 / AAIP, Argentina) y los Términos de Uso (`src/components/LegalModal.tsx`) desde Login y Carnet Digital.
7. **Roles operativos y trazabilidad:** Resolver el rol desde `perfiles_usuarios` (`admin`, `recepcion`, `accesos`) con fail-safe estricto a `accesos` (solo lectura en padrón y operación de puerta). `recepcion` ve únicamente la caja del turno de hoy y no puede eliminar socios ni editar Configuración global; solo `admin` elimina socios, ve finanzas históricas/por operador y modifica Configuración. Registrar trazabilidad de operador en `socios` (`creado_por`, `actualizado_por`, `updated_at`), `pagos` (`registrado_por`) y `accesos` (`registrado_por`).
8. **Ficha de socio (DNI y Emergencia) y anti-duplicados:** `socios` incluye los campos opcionales `dni` (normalizado sin puntos/espacios y con índice único parcial `idx_socios_dni_unique`), `contacto_emergencia_nombre` y `contacto_emergencia_telefono` visibles rápidamente en Recepción y Control de Acceso (con enlace directo `tel:` / WhatsApp). Prevenir duplicados bloqueando botones en envío, prevalidando DNI y homónimos (nombre+teléfono sin DNI requiere confirmación explícita), traduciendo errores `23505` y recuperando altas ante microcortes/timeouts de red.

## Comandos de Validación Obligatorios
Antes de dar por cerrado un cambio o subir a producción:
- `npm run lint` (`tsc --noEmit`)
- `npm test` (`vitest run`)
- `npm run build` (`vite build`)
