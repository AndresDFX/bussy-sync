# Despliegue n8n busy-sync (AWS) — guía de re-despliegue

> ⚠️ **ESTADO ACTUAL: DESMONTADO.** La infra se eliminó por completo (stack `n8n-busysync`,
> EC2, Elastic IP, schedules y bucket S3) porque un n8n persistente **no es 100% free tier**
> (`t4g.small` no es elegible y la Elastic IP se cobra siempre). Este documento queda como
> **guía para volver a desplegar** cuando se quiera. Para recrear: subir los JSON a un bucket
> y `aws cloudformation deploy --template-file n8n-simple.yaml ...` (ver más abajo).

n8n single-user desplegado con CloudFormation, basado en el patrón de `ai-sandbox`
(mvp-aws-ia) pero reducido a un solo servicio, con **apagado/encendido por horario**
para optimizar costo.

## Acceso

| | |
|---|---|
| **URL** | http://52.72.19.33 (Elastic IP estable) |
| **Usuario (owner)** | `julian.castano@siesa.com` |
| **Password** | _(se generó en el deploy; redactado — no se versiona ningún secreto)_ |
| **Workflows cargados** | `fanout-busy`, `ingest-google`, `ingest-outlook` (inactivos hasta poner credenciales) |

## Infraestructura (stack `n8n-busysync`, region us-east-1, cuenta 438095550710)

- **EC2** `i-0b53082c9eaf932bb` — t4g.small ARM64, Amazon Linux 2023.
- **n8n** en Docker, SQLite (datos en `/opt/n8n`), `:80 → 5678`. Imagen `docker.n8n.io/n8nio/n8n:latest`.
- **Elastic IP** `52.72.19.33` (dirección fija entre apagados).
- **Acceso de administración**: SSM (Session Manager / Run Command). **No hay SSH** (sin puerto 22, sin key pair).
- **Security Group**: solo entrante TCP 80 (n8n exige login de owner).
- **IAM**: rol de instancia con `AmazonSSMManagedInstanceCore` + lectura del bucket S3.
- **S3**: `s3://n8n-busysync-438095550710-use1/workflows/` (origen de los JSON al bootstrap).

## Horario de disponibilidad (ahorro de costo)

EventBridge Scheduler enciende/apaga la EC2:

| Schedule | Cron | Efecto |
|---|---|---|
| `n8n-busysync-start` | `cron(0 8 ? * MON-FRI *)` | Enciende 08:00 |
| `n8n-busysync-stop`  | `cron(0 17 ? * MON-FRI *)` | Apaga 17:00 |

Zona horaria: **America/Bogota**. Lunes a viernes. Fuera de ese horario la instancia
está **detenida** (sin cobro de cómputo).

> Para cambiar el horario: actualiza los parámetros `StartSchedule` / `StopSchedule` /
> `ScheduleTimezone` y vuelve a `cloudformation deploy`. Ejemplos de cron:
> todos los días `cron(0 8 ? * * *)`, solo apagar tarde `cron(30 18 ? * MON-FRI *)`.

## Costo aproximado (us-east-1, estimado)

| Concepto | Siempre encendido | Con horario 8–17 L-V |
|---|---|---|
| Cómputo t4g.small | ~$12.3/mes (730 h) | ~$3.3/mes (~195 h) |
| EBS 20 GB gp3 | ~$1.6/mes | ~$1.6/mes |
| IPv4 pública / EIP | ~$3.6/mes | ~$3.6/mes |
| **Total** | **~$17.5/mes** | **~$8.5/mes** |

Ahorro de cómputo ≈ **73%**. (La EIP se cobra aunque la instancia esté apagada; el ahorro
viene del cómputo detenido fuera de horario.)

## Comandos útiles (con el perfil AWS configurado)

```bash
# Encender/apagar manualmente
aws ec2 start-instances --instance-ids i-0b53082c9eaf932bb
aws ec2 stop-instances  --instance-ids i-0b53082c9eaf932bb

# Estado
aws ec2 describe-instances --instance-ids i-0b53082c9eaf932bb \
  --query "Reservations[0].Instances[0].State.Name" --output text

# Shell remota sin SSH (Session Manager)
aws ssm start-session --target i-0b53082c9eaf932bb

# Ver/ajustar horarios
aws scheduler get-schedule --name n8n-busysync-start
```

## Subir / re-importar workflows

Los JSON viven en S3. Para re-importar tras un cambio:

```bash
# 1) subir nuevos JSON
aws s3 cp busy-sync/fanout-busy.json s3://n8n-busysync-438095550710-use1/workflows/
# 2) en la instancia (vía SSM):
aws s3 cp s3://n8n-busysync-438095550710-use1/workflows/ /opt/busy-sync/ --recursive
docker exec n8n n8n import:workflow --separate --input=/import
```

## Desmontar todo (evitar cualquier costo)

```bash
aws cloudformation delete-stack --stack-name n8n-busysync   # borra EC2, EIP, SG, roles, schedules
# el bucket S3 se creó aparte; vaciarlo y borrarlo:
aws s3 rm s3://n8n-busysync-438095550710-use1 --recursive
aws s3 rb s3://n8n-busysync-438095550710-use1
```

> **Nota:** las credenciales AWS usadas están en `c:/Projects/Personal/test/.env`. El perfil
> CLI aislado se guardó en el scratchpad de la sesión (no en `~/.aws`).
