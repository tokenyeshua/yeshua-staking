# YESHUA Staking Protocol

Este repositorio contiene los contratos inteligentes (*smart contracts*) para el **Programa de Staking Personalizado** del ecosistema **Proyecto Yeshua**, desarrollado por **Project Yeshua** sobre la red de alto rendimiento **Solana**.

El protocolo está diseñado para ofrecer un modelo de staking seguro, transparente y no inflacionario con rendimientos anuales fijos (APY Fijo) escalonados por periodos de bloqueo, financiados a través de un pool comunitario dedicado de 368,000,000 $YESHUA.

---

## 📖 Tabla de Contenidos
1. [Resumen del Ecosistema](#-resumen-del-ecosistema)
2. [Requisitos de Negocio (Tokenomics)](#-requisitos-de-negocio-tokenomics)
3. [Especificaciones y Reglas de Staking](#-especificaciones-y-reglas-de-staking)
4. [Arquitectura del Sistema](#-arquitectura-del-sistema)
5. [Estructura del Proyecto](#-estructura-del-proyecto)
6. [Plan y Métricas de Ejecución de Pruebas (Integration Tests)](#-plan-y-métricas-de-ejecución-de-pruebas-integration-tests)
7. [Seguridad y Estándares Técnicos](#-seguridad-y-estándares-técnicos)
8. [Fases y Planificación del Desarrollo](#-fases-y-planificación-del-desarrollo)

---

## 🌟 Resumen del Ecosistema

**YESHUA** es un utility y governance token con un suministro fijo e inmutable de **2,300,000,000 tokens** (simbolizando a cada cristiano en el mundo). La filosofía del token es **anti-especulativa** y orientada al **impacto social y desarrollo comunitario**.

### Parámetros Técnicos del Token
*   **Ticker:** $YESHUA
*   **Decimales:** 9 (máxima granularidad en Solana/SPL).
*   **Estándar:** SPL Token compatible con Token-2022 (permite implementar *Transfer Hooks*).
*   **Autoridades:** Las autoridades de emisión (*Mint Authority*) y congelamiento (*Freeze Authority*) son irrevocablemente eliminadas tras la creación inicial de los tokens para garantizar la descentralización.

---

## 📊 Requisitos de Negocio (Tokenomics)

### Distribución de la Comunidad
De la asignación de **Comunidad + Ecosistema (32% del total)**, las recompensas de staking están financiadas de forma no inflacionaria:
*   **Pool de Recompensas de Staking:** 368,000,000 $YESHUA.
*   **Distribución:** Programada linealmente a lo largo de 48 meses (~7.67M de tokens/mes).

---

## 🔒 Especificaciones y Reglas de Staking

El contrato inteligente a implementar debe cumplir estrictamente con las siguientes reglas de negocio del *Whitepaper*:

### 1. Tiers de APY Fijo
A diferencia de los modelos con retornos variables, YESHUA ofrece retornos garantizados basados en el periodo de bloqueo seleccionado por el usuario:

| Tier | Periodo de Bloqueo | APY Fijo | Propósito / Perfil de Usuario |
| :--- | :---: | :---: | :--- |
| **Tier 1** | 30 días | **2.777%** | Flexible, nuevos usuarios |
| **Tier 2** | 90 días | **3.6101%** | Colaboradores a corto plazo |
| **Tier 3** | 180 días | **4.1655%** | Miembros activos a mediano plazo |
| **Tier 4** | 365 días | **4.9986%** | Defensores a largo plazo del protocolo (Techo absoluto) |

### 2. Penalización por Retiro Anticipado (*Early Unstake Penalty*)
*   Si un usuario retira sus tokens depositados **antes** de que finalice el periodo de bloqueo de su Tier, se le aplica una **penalización del 50% sobre las recompensas acumuladas hasta la fecha**.
*   Los tokens penalizados **no se destruyen ni se transfieren al equipo**, sino que **se reciclan y retornan al pool de recompensas de staking**, extendiendo la sostenibilidad económica del pool.

### 3. Periodo de Desvinculación (*Cooldown / Unbonding Period*)
*   Una vez que el usuario solicita el retiro (*unstake*), los tokens entran en un estado de **unbonding durante 7 días**.
*   Durante este periodo de 7 días, los tokens **no generan recompensas** y **no son transferibles** ni retirables de la bóveda.
*   Este mecanismo mitiga los retiros masivos inesperados y la volatilidad de mercado súbita (*flash unstake-dump*).

### 4. Capitalización Opcional (*Auto-compounding*)
*   Se proporcionará una función en el contrato para permitir el auto-interés compuesto on-chain (*auto-compound*), reinvirtiendo automáticamente las recompensas devengadas en la misma posición de staking.

### 5. Regla de Wallet Cap (2% del Supply)
*   **Límite Máximo:** Ninguna wallet individual puede poseer más de **46,000,000 $YESHUA (2% del suministro total)**.
*   El contrato de staking (bóveda PDA) estará excluido de este límite para permitir el depósito acumulado de la comunidad.

---

## 📐 Arquitectura del Sistema

### Flujo de Staking del Usuario

```mermaid
graph TD
    A[Staker: Posee $YESHUA] -->|1. Stake Tokens| B(Inicializar Posición de Staking)
    B -->|Transfiere tokens| C[(Bóveda PDA del Staking)]
    
    C --> D{¿Cumple Lock Period?}
    
    D -->|SÍ: Completado| E[Unstake con 100% de Rewards]
    D -->|NO: Retiro Anticipado| F[Early Unstake: 50% Penalty en Rewards]
    
    F -->|50% Rewards Penalizados| G[(Reciclado al Pool de Staking)]
    F -->|50% restante + Principal| H[Periodo de Cooldown: 7 días]
    E -->|Principal + 100% Rewards| H
    
    H -->|Pasados los 7 días| I[Retiro Completado a Wallet]
```

### Modelo de Cuentas y Direcciones Derivadas (PDAs)

El programa se estructurará sobre Solana utilizando el framework **Anchor** para modelar el estado on-chain.

1.  **Staking Vault (PDA):**
    *   Bóveda de token SPL de Solana que resguarda los tokens stakeados.
    *   Semilla: `[b"yeshua-staking-vault"]`
2.  **Stake Position Account (PDA):**
    *   Representa la posición de staking individual de un usuario para un depósito específico.
    *   Semilla: `[b"stake-position", staker_pubkey.as_ref(), position_index.to_le_bytes()]`
3.  **User Position Counter (PDA):**
    *   Cuenta que rastrea el número de posiciones activas/totales del usuario para poder derivar seeds únicas y secuenciales.
    *   Semilla: `[b"user-position-counter", staker_pubkey.as_ref()]`

```mermaid
classDiagram
    class StakePosition {
        +Pubkey staker
        +u64 amount
        +i64 lock_start
        +i64 lock_end
        +u8 tier
        +u64 rewards_accumulated
        +bool is_active
    }
    class UserPositionCounter {
        +u32 count
    }
    class StakingVault {
        +Pubkey Authority
    }
```

---

## 📁 Estructura del Proyecto

El desarrollo del contrato inteligente se organizará con la estructura modular estándar de Anchor:

```text
yeshua-staking/
├── Anchor.toml             # Configuración del entorno de Anchor
├── Cargo.toml              # Metadatos del workspace de Rust
├── package.json            # Scripts npm y dependencias de test en TS
├── programs/
│   └── yeshua-staking/     # Contrato inteligente principal
│       ├── Cargo.toml
│       └── src/
│           ├── lib.rs          # Punto de entrada principal y routing de instrucciones
│           ├── errors.rs       # Códigos de error personalizados del protocolo
│           ├── instructions/   # Lógica detallada por acción
│           │   ├── mod.rs
│           │   ├── initialize.rs # Inicialización del programa y bóveda
│           │   ├── stake.rs      # Apertura de posición de staking
│           │   ├── unstake.rs    # Cierre / Retiro con cálculo de penalidades
│           │   └── claim.rs      # Reclamación de recompensas acumuladas
│           └── state/          # Definición de cuentas de estado (structs)
│               ├── mod.rs
│               ├── position.rs
│               └── counter.rs
└── tests/
    └── yeshua-staking.ts   # Suite de pruebas automatizadas en TypeScript

---

## 🛠️ Comandos de Desarrollo y Verificación

Para trabajar en este repositorio, asegúrate de tener instalados **Rust**, **Solana CLI** y **Anchor**.

### 1. Clonar e Instalar Dependencias
Asegúrate de estar en el directorio `yeshua-staking-program/`:
```bash
cd yeshua-staking-program
yarn install
```

### 2. Compilar el Programa
Asegúrate de estar en el directorio `yeshua-staking-program/` (donde se encuentra `Anchor.toml`). Para verificar la compilación y generar los tipos de TypeScript (IDL):
```bash
anchor build
```

### 3. Ejecutar Pruebas Automatizadas
Desde la carpeta `yeshua-staking-program/`, ejecuta la suite de pruebas en Mocha/TypeScript:
```bash
anchor test
```

### 4. Generar Cliente Codama

El proyecto utiliza **Codama** (anteriormente Kinobi) para generar clientes ligeros de JavaScript/TypeScript adaptados al estándar de Solana Web3.js v2.0.

Para generar el cliente, ejecuta el siguiente comando desde el directorio `yeshua-staking-program`:
```bash
source ~/.nvm/nvm.sh && npx ts-node scripts/create-codama-client.ts
```
*(Nota: Si ya tienes `node` y `ts-node` en tu `PATH` global, puedes omitir la parte de `source ~/.nvm/nvm.sh` y ejecutar directamente `npx ts-node scripts/create-codama-client.ts`).*

#### 🚨 Solución a Problemas Comunes de Compilación (Troubleshooting)

Si al intentar ejecutar el script de generación del cliente de Codama te encuentras con errores de compilación similares a:
- **`Cannot find module 'path' or its corresponding type declarations`** / **`Cannot find module 'fs'`**
- **`Top-level 'await' expressions are only allowed when...`**
- **`error TS2578: Unused '@ts-expect-error' directive.`**

Sigue esta guía paso a paso para solucionarlos:

1. **Instalar los tipos de Node.js**:
   Asegúrate de tener instalados los tipos de Node en el proyecto como dependencia de desarrollo:
   ```bash
   yarn add -D @types/node
   ```

2. **Habilitar los tipos de Node en `tsconfig.json`**:
   Abre [tsconfig.json](./yeshua-staking-program/tsconfig.json) y añade `"node"` al arreglo de `"types"` dentro de `compilerOptions`:
   ```json
   "compilerOptions": {
     "types": [
       "mocha",
       "chai",
       "node"
     ]
   }
   ```

3. **Envolver la ejecución en una función asíncrona (`main`)**:
   Para evitar problemas de soporte de *Top-level await* en entornos CommonJS (estándar en Anchor), el script [create-codama-client.ts](./yeshua-staking-program/scripts/create-codama-client.ts) debe envolver sus llamadas asíncronas dentro de una función `main`:
   ```typescript
   const main = async () => {
       const idl = await loadAnchorIDL();
       const codama = createFromRoot(rootNodeFromAnchor(idl));
       const generatedPath = path.join("dist", "js-client");
       codama.accept(renderVisitor(generatedPath));
   };

   main().catch((error) => {
       console.error(error);
       process.exit(1);
   });
   ```

4. **Remover directivas `@ts-expect-error` redundantes**:
   Una vez que TypeScript tiene acceso a las declaraciones de tipos correctas y el archivo compila sin problemas, la directiva `// @ts-expect-error` que estuviera silenciando errores anteriores causará un error `TS2578 (Unused '@ts-expect-error' directive)`. Remueve el comentario para que compile limpiamente.

---

## 🧪 Plan y Métricas de Ejecución de Pruebas (Integration Tests)

El repositorio incluye una suite de pruebas de integración automatizadas en TypeScript ([yeshua-staking-program.ts](yeshua-staking-program/tests/yeshua-staking-program.ts)) que simula el ciclo de vida del staking para dos inversores independientes bajo la red local.

A continuación se detallan las métricas y los flujos exactos ejecutados en las pruebas para facilitar su seguimiento e inspección:

### 👥 Estado Inicial de Cuentas
*   **Investor A:** Balance Inicial = `10.000000000 YESHUA` ($10,000,000,000$ lamports)
*   **Investor B:** Balance Inicial = `10.000000000 YESHUA` ($10,000,000,000$ lamports)
*   **Bóveda de Recompensas (Reward Vault):** Fondeada con `1,000.000000000 YESHUA`

---

### 🛤️ Flujo Paso a Paso y Métricas Esperadas

#### [Paso 1] STAKE (T = 0s)
*   **Investor A** realiza un stake de **`1.000000000 YESHUA`** en **Tier 1** (APY Fijo: 2.777%, Bloqueo: 30 días).
    *   *Rendimiento esperado a madurez (30 días):* `2,282,465 lamports`
*   **Investor B** realiza un stake de **`3.000000000 YESHUA`** en **Tier 4** (APY Fijo: 4.9986%, Bloqueo: 365 días).
    *   *Rendimiento esperado al realizar Unstake Temprano (a los 3s, con penalidad del 50%):* `7 lamports`
*   **Saldos Post-Stake:**
    *   *Investor A:* `9.000000000 YESHUA`
    *   *Investor B:* `7.000000000 YESHUA`
    *   *Bóveda del Staking:* `4.000000000 YESHUA`

#### [Paso 2] WAIT & CLAIM (T = 3.1s)
*   Se realiza una pausa de 3 segundos (el tiempo de bloqueo del Tier 1 y 4 no ha expirado).
*   **Investor A** reclama las recompensas acumuladas de su posición en Tier 1 (Posición Index 0):
    *   *Recompensa Mínima Esperada (3s):* `2 lamports` (puede subir a **`3 lamports`** si por latencia del validador transcurren 4 segundos de tiempo de bloque).
    *   *Balance Post-Claim:* `~9.000000002` a `9.000000003 YESHUA`
*   **Investor B** reclama las recompensas acumuladas de su posición en Tier 4 (Posición Index 0):
    *   *Recompensa Mínima Esperada (3s):* `14 lamports` (puede subir a **`19 lamports`** si transcurren 4 segundos de tiempo de bloque).
    *   *Balance Post-Claim:* `~7.000000014` a `7.000000019 YESHUA`

#### [Paso 3] UNSTAKE (T = 3.2s)
*   **Investor A** realiza un *Unstake* de su posición. Al ser un retiro temprano (antes de los 30 días):
    *   Se le aplica la **penalización del 50%** sobre las nuevas recompensas acumuladas desde el último reclamo.
    *   Se desactiva la posición y se inicia el periodo de **cooldown de 7 días**.
*   **Investor B** realiza un *Unstake* de su posición. Al ser un retiro temprano (antes de los 365 días):
    *   Se le aplica la **penalización del 50%** sobre las nuevas recompensas acumuladas desde el último reclamo.
    *   Se desactiva la posición y se inicia el periodo de **cooldown de 7 días**.

#### [Paso 4] COOLDOWN WAIT & WITHDRAW (T = 13.5s)
*   El test realiza un intento de retiro inmediato de fondos post-unstake, el cual **falla con el error `CooldownNotElapsed`** debido a que los 7 días de cooldown no han transcurrido.
*   En entornos de producción o pruebas largas, una vez transcurridos los 7 días de cooldown, los inversionistas pueden retirar exitosamente su principal depositado más las recompensas acumuladas no penalizadas.

### ⚡ Configuración de Pruebas Rápidas (Rama: staking-fast)

Para facilitar una validación funcional expedita del ciclo completo (incluyendo el retiro exitoso de capital y recompensas), se ha creado la rama de desarrollo rápido **`staking-fast`**.

### ⚡ Configuración de Pruebas Rápidas (Rama: staking-fast)

Para facilitar una validación funcional expedita del ciclo completo (incluyendo el retiro exitoso de capital y recompensas), se ha creado la rama de desarrollo rápido **`staking-fast`**.

#### 🕒 Reducción de Tiempos
En esta rama, los parámetros de tiempo de la configuración se modifican a nivel del contrato inteligente (`init_config.rs`) para simular periodos cortos en lugar de los tiempos de producción:

| Parámetro | Tiempo en Producción (`dev`) | Tiempo en Pruebas Rápidas (`staking-fast`) |
| :--- | :---: | :---: |
| **Tier 1 Lock** | 30 días | **3 segundos** |
| **Tier 2 Lock** | 90 días | **10 segundos** |
| **Tier 3 Lock** | 180 días | **20 segundos** |
| **Tier 4 Lock** | 365 días | **30 segundos** |
| **Cooldown Period** | 7 días | **10 segundos** |

#### 🛣️ Comportamiento y Métricas en `staking-fast`

Cuando ejecutes la suite de pruebas bajo la rama `staking-fast`, el flujo se modifica de la siguiente manera y **todos los tests (incluyendo los de retiro exitoso) pasan al 100% (0 fallas)**:

*   **Paso 1 (Stake):** Los inversionistas realizan sus depósitos de 1 YESHUA (A) y 3 YESHUA (B).
*   **Paso 2 (Wait & Claim - T = 3.1s):**
    *   La pausa de 3.1 segundos es **mayor** al periodo de bloqueo de Tier 1 (3s). Por lo tanto, el depósito de **Investor A** ha madurado (*on-time*). El depósito de **Investor B** en Tier 4 (30s) sigue bloqueado (*early*).
    *   **Investor A** reclama **2 lamports** (su recompensa deja de acumularse al llegar a los 3s de madurez).
    *   **Investor B** reclama **14 lamports** (o **19 lamports** si por latencia se calculan 4s enteros).
*   **Paso 3 (Unstake - T = 3.2s):**
    *   **Investor A** realiza el *Unstake* de su posición madura (Tier 1). Se procesa sin penalidades (0%). Comienza el cooldown de 10 segundos.
    *   **Investor B** realiza el *Unstake* de su posición bloqueada (Tier 4). Se procesa con penalidad del 50% sobre los residuos acumulados desde el paso anterior. Comienza el cooldown de 10 segundos.
*   **Paso 4 (Withdraw - T = 13.7s):**
    *   El test realiza una pausa de **10.5 segundos** en Node.js.
    *   Dado que el cooldown en `staking-fast` es de 10 segundos, **este tiempo ha expirado exitosamente**.
    *   Las llamadas a `withdraw` de ambos usuarios **se ejecutan con éxito** y la suite de pruebas completa se aprueba con cero fallas.
    *   **Saldos Finales Esperados Post-Retiro:**
        *   *Investor A:* `10.000000002` (o `10.000000003`) YESHUA (recupera su 1 YESHUA de principal + 2/3 lamports de recompensa).
        *   *Investor B:* `10.000000014` (o `10.000000016` según latencia) YESHUA (recupera sus 3 YESHUA de principal + 14 lamports reclamados anteriormente + 0/2 lamports de recompensa acumulada remanente).

#### 📊 Resultados de la Corrida de Pruebas Real (`staking-fast`)

En la corrida de pruebas local realizada tras el reinicio del validador, se obtuvieron las siguientes métricas exactas, confirmando el correcto funcionamiento del smart contract:

1. **Reclamo de Recompensas (Paso 2):**
   * **Investor A (Tier 1):** Reclamó **`2 lamports`** ($0.000000002$ YESHUA).
   * **Investor B (Tier 4):** Reclamó **`14 lamports`** ($0.000000014$ YESHUA).
2. **Desacumulado Post-Unstake (Paso 3):**
   * **Investor A:** Posición desactivada con **`0 lamports`** acumulados pendientes (recompensas completamente reclamadas y maduradas).
   * **Investor B:** Posición desactivada con **`0 lamports`** (o **`2 lamports`** según latencia) acumulados remanentes tras aplicar la **penalización del 50%** por retiro anticipado.
3. **Retiro y Saldos Finales (Paso 4):**
   * El cooldown de 10 segundos transcurrió correctamente y se liberaron las transferencias.
   * **Investor A Balance Final:** **`10.000000002 YESHUA`** ($10,000,000,002$ lamports).
   * **Investor B Balance Final:** **`10.000000014 YESHUA`** ($10,000,000,014$ lamports).

> [!NOTE]
> Las variaciones en las recompensas finales (ej. 10.000000034 vs 10.000000040) son completamente normales en Solana y dependen de si transcurrió un nuevo bloque entre las transacciones de Reclamo y Unstake del inversor. Si se procesan en el mismo bloque, el remanente acumulado es 0 lamports.

---

## 🛡️ Seguridad y Estándares Técnicos

Para garantizar la integridad y seguridad del protocolo de staking en la Solana Virtual Machine (SVM), se aplicarán los siguientes estándares rigurosamente:

1.  **Protección de Aritmética (Checked Math):**
    *   Todos los cálculos de tiempo transcurrido, recompensas de APY fijos, penalizaciones del 50%, y sumas/restas de balances se realizarán obligatoriamente utilizando operaciones seguras en Rust (`checked_add`, `checked_sub`, `checked_mul`, `checked_div`).
2.  **Validación de Cuentas (Constraint Checks):**
    *   Uso estricto de validadores y macros de Anchor (`#[account(mut, has_one = ...)]`, `seeds = [...]`, `bump`) para prevenir ataques de sustitución de cuentas (*Account Substitution*).
3.  **Prevención de Reentrancy y Doble Inicialización:**
    *   Lógica estructurada siguiendo el patrón *Checks-Effects-Interactions*.
    *   Validaciones nativas de Anchor para discriminar cuentas e impedir inicializaciones duplicadas.
4.  **Circuito de Pausa de Emergencia (Emergency Pause):**
    *   Se implementa la instrucción `toggle_pause(paused)`, que permite a la cuenta administradora global (Multisig 3/5 o DAO) activar el estado de pausa.
    *   Cuando el contrato está pausado (`is_paused = true`), las operaciones del ciclo de vida del staking (`stake`, `unstake`, `claim_rewards` y `withdraw`) se deshabilitan inmediatamente para prevenir manipulación o drenaje en caso de incidentes.
5.  **Mecanismo de Retiro Seguro (Principal Protegido):**
    *   La lógica de retiro (`withdraw`) ha sido optimizada para verificar la liquidez disponible en el `reward_vault`. Si el vault está vacío o subfondeado, se pagan únicamente las recompensas que se puedan cubrir, pero **se transfiere el 100% del principal del usuario y se cierra la cuenta con éxito**, evitando que el capital quede bloqueado debido a insolvencias del pool de recompensas.
6.  **Auditoría de Código:**
    *   El código entregado pasará por una **auditoría externa de primer nivel** previa al despliegue en Mainnet. Todas las vulnerabilidades de severidad Media, Alta o Crítica serán resueltas.

---

