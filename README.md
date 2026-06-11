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
6. [Seguridad y Estándares Técnicos](#-seguridad-y-estándares-técnicos)
7. [Fases y Planificación del Desarrollo](#-fases-y-planificación-del-desarrollo)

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
| **Tier 1** | 30 días | **5%** | Flexible, nuevos usuarios |
| **Tier 2** | 90 días | **8%** | Colaboradores a corto plazo |
| **Tier 3** | 180 días | **10%** | Miembros activos a mediano plazo |
| **Tier 4** | 365 días | **12%** | Defensores a largo plazo del protocolo |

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
```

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
4.  **Auditoría de Código:**
    *   El código entregado pasará por una **auditoría externa de primer nivel** previa al despliegue en Mainnet. Todas las vulnerabilidades de severidad Media, Alta o Crítica serán resueltas.

---

## 📅 Fases y Planificación del Desarrollo

De acuerdo con el contrato de desarrollo firmado, el proyecto se divide en las siguientes etapas clave:

*   **Hito 1: Inicio del Proyecto (Completado)**
    *   Alineamiento técnico, firma de bases de contrato y preparación del repositorio de trabajo.
*   **Hito 2: Entrega de Código y Despliegue Funcional en Devnet/Testnet (Plazo: 30 de junio de 2026)**
    *   Desarrollo completo de los smart contracts del staking.
    *   Desarrollo de scripts de despliegue y documentación técnica.
    *   Creación de la suite de pruebas unitarias robustas en TypeScript (`tests/yeshua-staking.ts`).
    *   Despliegue inicial exitoso en devnet/testnet de Solana para validación funcional del equipo de Project Yeshua.
*   **Hito 3: Auditoría y Despliegue en Mainnet**
    *   Soporte técnico y coordinación durante la auditoría externa.
    *   Resolución de hallazgos reportados en la auditoría.
    *   Despliegue definitivo de la versión auditada y asegurada en la red principal (Mainnet) de Solana.
    *   15 días de soporte técnico de estabilización post-despliegue.