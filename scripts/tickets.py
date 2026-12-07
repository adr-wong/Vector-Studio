#!/usr/bin/env python3
"""Gestor CLI de tickets de Vector Studio.

Gestiona los tickets Markdown con frontmatter ubicados en la carpeta
tickets/ (resuelta relativa a este archivo).
"""

import argparse
import datetime
import os
import re
import sys
import textwrap
from pathlib import Path
from typing import Optional

TICKETS_DIR: Path = Path(__file__).resolve().parent.parent / "tickets"

CAMPOS_ORDEN: list[str] = [
    "id",
    "tipo",
    "prioridad",
    "estado",
    "titulo",
    "descripcion",
    "pasos_reproducir",
    "fase_origen",
    "fecha_creacion",
    "fecha_cierre",
    "resolucion",
    "causa_raiz",
    "verificacion",
    "notas",
    "etiquetas",
]

CAMPOS_MULTILINEA: set[str] = {
    "descripcion",
    "pasos_reproducir",
    "notas",
    "resolucion",
    "causa_raiz",
    "verificacion",
}

CAMPOS_OBLIGATORIOS_NEW: list[str] = [
    "tipo",
    "prioridad",
    "estado",
    "titulo",
    "descripcion",
    "fase_origen",
]


class Ticket(dict):
    """Diccionario tipado que representa un ticket."""

    def __init__(self) -> None:
        super().__init__()
        for campo in CAMPOS_ORDEN:
            self[campo] = ""


def hoy() -> str:
    """Devuelve la fecha actual en formato YYYY-MM-DD."""
    return datetime.date.today().strftime("%Y-%m-%d")


def _descomentar(valor: str) -> str:
    """Quita comillas dobles que rodean un valor escalar."""
    if len(valor) >= 2 and valor[0] == '"' and valor[-1] == '"':
        return valor[1:-1]
    return valor


def parse_frontmatter(texto: str) -> dict[str, str]:
    """Parsea el bloque frontmatter entre las dos lineas ---.

    Devuelve un diccionario clave -> valor. Los valores multilinea (|) se
    unen dedentando las lineas siguientes indentadas.
    """
    lineas = texto.splitlines()
    datos: dict[str, str] = {}
    if not lineas or lineas[0].strip() != "---":
        return datos

    fin: Optional[int] = None
    for i in range(1, len(lineas)):
        if lineas[i].strip() == "---":
            fin = i
            break
    if fin is None:
        return datos

    fm = lineas[1:fin]
    i = 0
    while i < len(fm):
        linea = fm[i]
        if ":" not in linea:
            i += 1
            continue
        clave, _, valor = linea.partition(":")
        clave = clave.strip()
        valor = valor.strip()
        valor = _descomentar(valor)

        if valor == "|":
            i += 1
            bloque: list[str] = []
            while i < len(fm) and fm[i] != "" and fm[i][0] in (" ", "\t"):
                bloque.append(fm[i])
                i += 1
            valor = textwrap.dedent("\n".join(bloque))

        datos[clave] = valor
        i += 1

    return datos


def extraer_cuerpo(texto: str) -> str:
    """Devuelve el cuerpo markdown despues del cierre del frontmatter."""
    lineas = texto.splitlines()
    if not lineas or lineas[0].strip() != "---":
        return ""
    fin: Optional[int] = None
    for i in range(1, len(lineas)):
        if lineas[i].strip() == "---":
            fin = i
            break
    if fin is None:
        return ""
    cuerpo = "\n".join(lineas[fin + 1:])
    return cuerpo.strip()


def cargar_tickets() -> list[tuple[Path, Ticket]]:
    """Carga todos los tickets de la carpeta tickets/ ordenados por ID numerico."""
    if not TICKETS_DIR.is_dir():
        return []

    resultados: list[tuple[Path, Ticket]] = []
    ignorar = {"plantilla.md", "README.md"}

    for archivo in sorted(TICKETS_DIR.glob("*.md")):
        if archivo.name in ignorar:
            continue
        texto = archivo.read_text(encoding="utf-8")
        datos = parse_frontmatter(texto)
        ticket = Ticket()
        for campo in CAMPOS_ORDEN:
            ticket[campo] = datos.get(campo, "")
        # etiquetas puede estar ausente en tickets antiguos
        if "etiquetas" not in datos:
            ticket["etiquetas"] = ""
        resultados.append((archivo, ticket))

    resultados.sort(key=lambda par: int(par[1]["id"]) if par[1]["id"].isdigit() else 0)
    return resultados


def _numero_id(ticket: Ticket) -> int:
    id_texto = ticket["id"]
    if id_texto.isdigit():
        return int(id_texto)
    return 0


def _id_coincide(ticket: Ticket, id_buscado: str) -> bool:
    if ticket["id"] == id_buscado:
        return True
    if id_buscado.isdigit() and ticket["id"].isdigit():
        return int(ticket["id"]) == int(id_buscado)
    return False


def buscar_ticket(id_buscado: str) -> Optional[tuple[Path, Ticket]]:
    """Busca un ticket por ID. Devuelve (archivo, ticket) o None."""
    for archivo, ticket in cargar_tickets():
        if _id_coincide(ticket, id_buscado):
            return archivo, ticket
    return None


def _formatear_escalar(valor: str) -> str:
    """Formatea un valor escalar para escribirlo en el frontmatter."""
    if valor == "":
        return ""
    if any(c in valor for c in ' ":;\n\t'):
        return f'"{valor}"'
    return valor


def serializar_ticket(ticket: Ticket) -> str:
    """Serializa un ticket a texto de frontmatter completo."""
    lineas: list[str] = ["---"]
    for clave in CAMPOS_ORDEN:
        valor = ticket.get(clave, "")
        if clave in CAMPOS_MULTILINEA and valor != "":
            lineas.append(f"{clave}: |")
            for sublinea in valor.split("\n"):
                lineas.append(f"  {sublinea}")
        else:
            lineas.append(f"{clave}: {_formatear_escalar(valor)}")
    lineas.append("---")
    return "\n".join(lineas) + "\n"


def _reemplazar_campo_frontmatter(lineas: list[str], clave: str, nuevo_valor: str) -> None:
    """Reemplaza el valor de un campo escalar en una lista de lineas del frontmatter."""
    for i, linea in enumerate(lineas):
        linea_strip = linea.strip()
        if not linea_strip.startswith(clave + ":"):
            continue
        indent = linea[: len(linea) - len(linea.lstrip())]
        dos_puntos = linea_strip.index(":")
        prefijo = linea_strip[: dos_puntos + 1]  # "clave:"
        valor_actual = linea_strip[dos_puntos + 1:].strip()
        entrecomillado = (
            len(valor_actual) >= 2
            and valor_actual[0] == '"'
            and valor_actual[-1] == '"'
        )
        if nuevo_valor == "":
            lineas[i] = f"{indent}{prefijo} "
        elif entrecomillado:
            lineas[i] = f'{indent}{prefijo} "{nuevo_valor}"'
        else:
            lineas[i] = f"{indent}{prefijo} {nuevo_valor}"
        return


def cmd_list(filtro_estado: Optional[str], filtro_tipo: Optional[str], filtro_prioridad: Optional[str]) -> int:
    tickets = cargar_tickets()

    filtrados: list[tuple[Path, Ticket]] = []
    for archivo, ticket in tickets:
        if filtro_estado is not None and ticket["estado"] != filtro_estado:
            continue
        if filtro_tipo is not None and ticket["tipo"] != filtro_tipo:
            continue
        if filtro_prioridad is not None and ticket["prioridad"] != filtro_prioridad:
            continue
        filtrados.append((archivo, ticket))

    print(f"{'ID':<6} {'Tipo':<10} {'Prioridad':<10} {'Estado':<10} Título")
    print("-" * 70)
    for _, ticket in filtrados:
        print(
            f"{ticket['id']:<6} {ticket['tipo']:<10} "
            f"{ticket['prioridad']:<10} {ticket['estado']:<10} {ticket['titulo']}"
        )

    abiertos = sum(1 for _, t in filtrados if t["estado"] == "abierto")
    cerrados = sum(1 for _, t in filtrados if t["estado"] == "cerrado")
    print("-" * 70)
    print(f"Resumen: {abiertos} abiertos, {cerrados} cerrados (total {len(filtrados)})")
    return 0


def cmd_show(id_buscado: str) -> int:
    resultado = buscar_ticket(id_buscado)
    if resultado is None:
        print(f"Error: no existe el ticket con id '{id_buscado}'.")
        return 1

    _, ticket = resultado
    archivo, _texto_path = resultado
    texto = archivo.read_text(encoding="utf-8")
    cuerpo = extraer_cuerpo(texto)

    print(f"Ticket {ticket['id']}")
    print("-" * 40)
    for campo in CAMPOS_ORDEN:
        valor = ticket.get(campo, "")
        etiqueta = campo.replace("_", " ").title()
        if valor == "":
            print(f"{etiqueta}: ")
        elif campo in CAMPOS_MULTILINEA and "\n" in valor:
            print(f"{etiqueta}: |")
            for sublinea in valor.split("\n"):
                print(f"  {sublinea}")
        else:
            print(f"{etiqueta}: {valor}")

    if cuerpo:
        print("-" * 40)
        print("Cuerpo:")
        print(cuerpo)

    return 0


def _slug(texto: str) -> str:
    """Genera un slug simple: minusculas, espacios a guiones, sin caracteres especiales."""
    acentos = {
        "á": "a", "é": "e", "í": "i", "ó": "o", "ú": "u", "ü": "u", "ñ": "n",
        "Á": "A", "É": "E", "Í": "I", "Ó": "O", "Ú": "U", "Ü": "U", "Ñ": "N",
    }
    texto = "".join(acentos.get(c, c) for c in texto)
    texto = texto.lower()
    texto = re.sub(r"[^a-z0-9\s]", "", texto)
    texto = re.sub(r"\s+", "-", texto.strip())
    texto = texto.strip("-")
    return texto


def _siguiente_id(tickets: list[tuple[Path, Ticket]]) -> str:
    maximo = 0
    for _, ticket in tickets:
        num = _numero_id(ticket)
        if num > maximo:
            maximo = num
    return str(maximo + 1).zfill(max(3, len(str(maximo + 1))))


def cmd_new() -> int:
    tickets = cargar_tickets()
    nuevo_id = _siguiente_id(tickets)
    fecha = hoy()

    print("Crear ticket nuevo (campos obligatorios: tipo, prioridad, estado, titulo, descripcion, fase_origen)")
    tipo = input("Tipo (bug/feature/ux/tarea): ").strip()
    prioridad = input("Prioridad (baja/media/alta/critica): ").strip()
    estado = input("Estado (abierto/cerrado) [abierto]: ").strip() or "abierto"
    titulo = input("Titulo: ").strip()
    descripcion = input("Descripcion: ").strip()
    fase_origen = input("Fase origen: ").strip()
    etiquetas = input("Etiquetas (opcional, separadas por comas): ").strip()

    ticket = Ticket()
    ticket["id"] = nuevo_id
    ticket["tipo"] = tipo
    ticket["prioridad"] = prioridad
    ticket["estado"] = estado
    ticket["titulo"] = titulo
    ticket["descripcion"] = descripcion
    ticket["pasos_reproducir"] = ""
    ticket["fase_origen"] = fase_origen
    ticket["fecha_creacion"] = fecha
    ticket["fecha_cierre"] = ""
    ticket["resolucion"] = ""
    ticket["causa_raiz"] = ""
    ticket["verificacion"] = ""
    ticket["notas"] = ""
    ticket["etiquetas"] = etiquetas

    slug = _slug(titulo) if titulo else "ticket"
    nombre_archivo = f"{nuevo_id}-{slug}.md"
    ruta = TICKETS_DIR / nombre_archivo

    if ruta.exists():
        print(f"Error: el archivo {ruta} ya existe.")
        return 1

    TICKETS_DIR.mkdir(parents=True, exist_ok=True)
    ruta.write_text(serializar_ticket(ticket), encoding="utf-8")

    print(f"Ticket creado: id={nuevo_id}, archivo: {ruta}")
    return 0


def cmd_close(id_buscado: str) -> int:
    resultado = buscar_ticket(id_buscado)
    if resultado is None:
        print(f"Error: no existe el ticket con id '{id_buscado}'.")
        return 1

    archivo, ticket = resultado
    if ticket["estado"] == "cerrado":
        print(f"El ticket {id_buscado} ya esta cerrado.")
        return 0

    texto = archivo.read_text(encoding="utf-8")
    lineas = texto.splitlines()
    fecha = hoy()
    _reemplazar_campo_frontmatter(lineas, "estado", "cerrado")
    _reemplazar_campo_frontmatter(lineas, "fecha_cierre", f'"{fecha}"')
    archivo.write_text("\n".join(lineas) + "\n", encoding="utf-8")

    print(f"Ticket {id_buscado} cerrado. fecha_cierre = {fecha}")
    return 0


def cmd_open(id_buscado: str) -> int:
    resultado = buscar_ticket(id_buscado)
    if resultado is None:
        print(f"Error: no existe el ticket con id '{id_buscado}'.")
        return 1

    archivo, ticket = resultado
    if ticket["estado"] == "abierto":
        print(f"El ticket {id_buscado} ya esta abierto.")
        return 0

    texto = archivo.read_text(encoding="utf-8")
    lineas = texto.splitlines()
    _reemplazar_campo_frontmatter(lineas, "estado", "abierto")
    _reemplazar_campo_frontmatter(lineas, "fecha_cierre", "")
    archivo.write_text("\n".join(lineas) + "\n", encoding="utf-8")

    print(f"Ticket {id_buscado} abierto. fecha_cierre vaciado.")
    return 0


def _contiene_texto(ticket: Ticket, texto: str) -> bool:
    texto_lower = texto.lower()
    for campo in ("titulo", "descripcion", "notas"):
        if texto_lower in ticket.get(campo, "").lower():
            return True
    return False


def cmd_search(texto: str) -> int:
    tickets = cargar_tickets()
    coincidencias = [
        (archivo, ticket) for archivo, ticket in tickets if _contiene_texto(ticket, texto)
    ]

    print(f'Busqueda de "{texto}" en titulo, descripcion y notas')
    print(f"{'ID':<6} {'Tipo':<10} {'Prioridad':<10} {'Estado':<10} Título")
    print("-" * 70)
    for _, ticket in coincidencias:
        print(
            f"{ticket['id']:<6} {ticket['tipo']:<10} "
            f"{ticket['prioridad']:<10} {ticket['estado']:<10} {ticket['titulo']}"
        )
    print("-" * 70)
    print(f"Resumen: {len(coincidencias)} ticket(es) coincidente(s)")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Gestor de tickets de Vector Studio")
    sub = parser.add_subparsers(dest="comando")

    p_list = sub.add_parser("list", help="Listar tickets")
    p_list.add_argument("--estado", choices=["abierto", "cerrado"], help="Filtrar por estado")
    p_list.add_argument("--tipo", choices=["bug", "feature", "ux", "tarea"], help="Filtrar por tipo")
    p_list.add_argument("--prioridad", choices=["baja", "media", "alta", "critica"], help="Filtrar por prioridad")

    p_show = sub.add_parser("show", help="Mostrar detalle de un ticket")
    p_show.add_argument("id", help="ID del ticket")

    sub.add_parser("new", help="Crear un ticket nuevo")

    p_close = sub.add_parser("close", help="Cerrar un ticket")
    p_close.add_argument("id", help="ID del ticket")

    p_open = sub.add_parser("open", help="Abrir un ticket")
    p_open.add_argument("id", help="ID del ticket")

    p_search = sub.add_parser("search", help="Buscar tickets por texto")
    p_search.add_argument("texto", help="Texto a buscar")

    return parser


def main(argv: Optional[list[str]] = None) -> int:
    if argv is None:
        argv = sys.argv[1:]

    if not argv:
        argv = ["list"]

    parser = build_parser()
    args = parser.parse_args(argv)

    comando = args.comando
    if comando == "list" or comando is None:
        return cmd_list(args.estado, args.tipo, args.prioridad)
    if comando == "show":
        return cmd_show(args.id)
    if comando == "new":
        return cmd_new()
    if comando == "close":
        return cmd_close(args.id)
    if comando == "open":
        return cmd_open(args.id)
    if comando == "search":
        return cmd_search(args.texto)

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
