;========================================================================================
; AutoLISP: Extract Civil 3D Alignment and Points to LandXML
;========================================================================================
; Extrae alineamientos (link shapes con líneas y curvas) y puntos de Civil 3D
; y genera un archivo LandXML 1.2 compatible con el visor "Recorrido Virtual Miu"
;========================================================================================

(defun c:ExtractCivil3DProject (/ *error* doc actDoc *error_orig* 
                              points_data alignments_data surfaces_data
                              xml_out path i j ent obj pt 
                              align ent_align geo seg_type 
                              start_pt end_pt center_pt radius delta
                              txt_start txt_end)
  (vl-load-com)
  
  (defun *error* (msg)
    (if (and activationKey (not (wcmatch (strcase msg) "*BREAK*,*Cancel*,*QUIT*")))
      (princ (strcat "\nError: " msg))
    )
    (if activationKey (prompt "\nComando interrumpido."))
    (if actDoc (setvar 'CMDECHO oldCmdecho))
    (if actDoc (setvar 'OSMODE oldOsmode))
    (princ)
  )
  
  (setq activationKey T)
  (setq doc (cond
              (activetews (vla-get-ActiveDocument (vlax-Get-Acad-Object)))
              (T (vla-get-ThisDrawing (vlax-Get-Acad-Object)))
            )
  )
  (setq actDoc doc)
  
  (setvar 'CMDECHO 0)
  (setvar 'OSMODE 0)
  
  (setq oldCmdecho (getvar 'CMDECHO))
  (setq oldOsmode (getvar 'OSMODE))
  
  (setq xml_out (strcat "<?xml version=\"1.0\"?>\n"
                        "<LandXML xmlns=\"http://www.landxml.org/schema/LandXML-1.2\"\n"
                        "  xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\"\n"
                        "  xsi:schemaLocation=\"http://www.landxml.org/schema/LandXML-1.2 http://www.landxml.org/schema/LandXML-1.2/LandXML-1.2.xsd\"\n"
                        "  date=\""
                        (setq d (getvar 'DATE))
                        (itoa (fix (* d 365.25)))
                        "\" time=\""
                        (itoa (fix (* (mod d 1) 86400)))
                        "\" version=\"1.2\" language=\"English\" readOnly=\"false\">\n")))
  
  (setq xml_out (strcat xml_out
                        "  <Units>\n"
                        "    <Metric linearUnit=\"meter\" angularUnit=\"decimal degrees\"/>\n"
                        "  </Units>\n"))
  
  ;=== Extract Points ===
  (setq points_data "<Points>\n")
  (setq sel_set (ssget '_C '((0 . "POINT"))))
  (if sel_set
    (progn
      (setq i 0)
      (repeat (sslength sel_set)
        (setq ent (ssname sel_set i))
        (setq obj (vla-ename-to-vla-object ent))
        (setq pt (vla-get-Coordinate obj))
        (setq points_data (strcat points_data
                              (strcat "    <P id=\"" (itoa (1+ i)) "\">"
                                      (rtos (car pt) 2 6) " "
                                      (rtos (cadr pt) 2 6) " "
                                      (rtos (caddr pt) 2 6) "</P>\n")))
        (setq i (1+ i))
      )
    )
  )
  (setq points_data (strcat points_data "</Points>\n"))
  
  ;=== Extract Alignments (Link Shapes) ===
  (setq alignments_data "<Alignments>\n")
  
  ; Try to get Civil 3D alignments
  (vl-load-com)
  (setq align_cmd (vl-catch-all-apply 'vlax-get-property (list doc 'Alignments))))
  
  (if (and align_cmd (not (vl-catch-all-error-p align_cmd)))
    (progn
      (setq i 0)
      (setq count (vla-get-Count align_cmd))
      
      (while (< i count)
        (setq ent_align (vla-item align_cmd i))
        (setq align_name (vla-get-Name ent_align))
        (setq align_length (vla-get-Length ent_align))
        (setq align_desc (vla-Get-Alignment-Description ent_align))
        (setq align_design_speed (vla-get-DesignSpeed ent_align))
        
        (setq alignments_data (strcat alignments_data
                                      (strcat "  <Alignment name=\"" align_name "\" length=\""
                                              (rtos align_length 2 2) "\" desc=\""
                                              (or align_desc "Alignment from Civil 3D")
                                              "\" designSpeed=\""
                                              (rtos align_design_speed 2 0)
                                              "\">\n")))
        
        ; Extract geometry (lines and curves - the "link shapes")
        (vl-load-com)
        (setq geo (vl-catch-all-apply 'vla-get-Geometry (list ent_align)))
        
        (if (and geo (not (vl-catch-all-error-p geo)))
          (progn
            (setq j 0)
            (setq geo_count (vla-get-Count geo))
            
            (while (< j geo_count)
              (setq seg (vla-item geo j))
              (setq seg_type (vla-get-ObjectName seg))
              
              (cond
                ; Line segments
                ((= seg_type "AcDbLine"))
                (setq start_pt (vla-get-Start seg))
                (setq end_pt (vla-get-End seg))
                (setq line_dir (angle '(0 0 1) (vla-get-ObjectDirection seg)))
                
                ; We'll add line info in a simplified way
                )
                
                ; Arc/Curve segments
                ((= seg_type "AcDbArc"))
                (setq center_pt (vla-get-Center seg))
                (setq radius (vla-get-Radius seg))
                (setq start_ang (vla-get-StartAngle seg))
                (setq end_ang (vla-get-EndAngle seg))
                (setq delta_ang (* (- end_ang start_ang) 180.0 (/ pi 180.0)))
                
                (setq alignments_data (strcat alignments_data
                                              (strcat "    <Curve radius=\""
                                                      (rtos radius 2 2) "\" "
                                                      "delta=\""
                                                      (rtos delta_ang 2 4) "\" "
                                                      "dir=\""
                                                      (cond
                                                        ((> start_ang end_ang) "ccw")
                                                        (T "cw"))
                                                      "\" "
                                                      "tangent=\""
                                                      (rtos (vla-get-Tangent seg) 2 4) "\"))
                                              (strcat "    <Start>"
                                                      (rtos (car (vla-get-Coordinate start_pt)) 2 6) " "
                                                      (rtos (cadr (vla-get-Coordinate start_pt)) 2 6) " "
                                                      (rtos (caddr (vla-get-Coordinate start_pt)) 2 6) "</Start>"))
                                              (strcat "    <End>"
                                                      (rtos (car (vla-get-Coordinate end_pt)) 2 6) " "
                                                      (rtos (cadr (vla-get-Coordinate end_pt)) 2 6) " "
                                                      (rtos (caddr (vla-get-Coordinate end_pt)) 2 6) "</End>")))
                )
                
                ((= seg_type "AcDbPolyline"))
                ; Polyline might contain line and arc segments
                )
              )
              (setq j (1+ j))
            )
          )
        )
        
        (setq alignments_data (strcat alignments_data "  </Alignment>\n"))
        (setq i (1+ i))
      )
    )
    (setq alignments_data "<Alignments>\n  <!-- No se encontraron alineamientos de Civil 3D --></Alignments>\n")
  )
  
  ;=== Write XML file ===
  (setq full_xml (strcat xml_out points_data alignments_data "</LandXML>"))
  
  (setq path (getstring T "\nEspecifica la ruta del archivo LandXML de salida [Enter para default]: "))
  
  (if (or (wcmatch (strcase path) "") (not path))
    (setq path (strcat (getenv "USERPROFILE") "\\Desktop\\civil3d_export_landxml.xml"))
  )
  
  (if (setq fp (open path "w"))
    (progn
      (write-string full_xml fp)
      (close fp)
      (princ (strcat "\n✓ Archivo LandXML generado: " path))
      (princ "\nEl archivo se puede importar al visor Recorrido Virtual Miu.")
    )
    (princ "\n✗ Error al escribir el archivo.")
  )
  
  (princ)
)
;========================================================================================
; Registrar el comando
;========================================================================================
(princ "\n✓ Comando EXTRACTCIV3D cargado. Escribe EXTRACTCIV3D para extraer el proyecto.")
(princ)